"""Set the two Explorer display strings in the pinned Windows Electron executable."""
from ctypes import WINFUNCTYPE, WinDLL, WinError, create_string_buffer, string_at
from ctypes.wintypes import BOOL, DWORD, HANDLE, LPCWSTR, LPVOID, WORD
from struct import pack, unpack_from
import sys

path, display, version = sys.argv[1:]
kernel = WinDLL("kernel32", use_last_error=True)


def api(name, result, *args):
    fn = getattr(kernel, name)
    fn.restype, fn.argtypes = result, args

    def checked(*values):
        value = fn(*values)
        if not value:
            raise WinError()
        return value
    return checked


def utf16(text):
    return (text + "\0").encode("utf-16le")


def aligned(data):
    return data + b"\0" * (-len(data) % 4)


def block(key, value=b"", children=(), text=False):
    data = aligned(b"\0" * 6 + utf16(key)) + value
    for child in children:
        data = aligned(data) + child
    return pack("<HHH", len(data), len(value) // (2 if text else 1), int(text)) + data[6:]


# Preserve the fixed Electron runtime version for diagnostics. Use the original
# resource language and ID so Windows cannot pick an unmodified second entry.
module = api("LoadLibraryExW", HANDLE, LPCWSTR, HANDLE, DWORD)(path, None, 2)
languages = []
callback = WINFUNCTYPE(BOOL, HANDLE, LPVOID, LPVOID, WORD, LPVOID)
collect = callback(lambda _h, _t, _n, lang, _p: languages.append(lang) or True)
api("EnumResourceLanguagesW", BOOL, HANDLE, LPVOID, LPVOID, callback, LPVOID)(module, 16, 1, collect, None)
lang, = languages
resource = api("FindResourceW", HANDLE, HANDLE, LPVOID, LPVOID)(module, 1, 16)
loaded = api("LoadResource", HANDLE, HANDLE, HANDLE)(module, resource)
size = api("SizeofResource", DWORD, HANDLE, HANDLE)(module, resource)
raw = string_at(api("LockResource", LPVOID, HANDLE)(loaded), size)
api("FreeLibrary", BOOL, HANDLE)(module)
fixed = raw[40:92]
if unpack_from("<I", fixed)[0] != 0xFEEF04BD:
    raise ValueError("Invalid VS_FIXEDFILEINFO")
major, minor, patch, build = unpack_from("<4H", fixed, 8)
fields = {
    "FileDescription": display, "ProductName": display, "ProductVersion": version,
    "FileVersion": f"{minor}.{major}.{build}.{patch}", "OriginalFilename": "electron.exe",
    "LegalCopyright": "Copyright Electron contributors",
}
strings = [block(key, utf16(value), text=True) for key, value in fields.items()]
table = block(f"{lang:04x}04b0", children=strings, text=True)
translation = block("Translation", pack("<HH", lang, 1200))
info = block("VS_VERSION_INFO", fixed, [
    block("StringFileInfo", children=[table], text=True),
    block("VarFileInfo", children=[translation], text=True),
])
update = api("BeginUpdateResourceW", HANDLE, LPCWSTR, BOOL)(path, False)
finish = api("EndUpdateResourceW", BOOL, HANDLE, BOOL)
try:
    api("UpdateResourceW", BOOL, HANDLE, LPVOID, LPVOID, WORD, LPVOID, DWORD)(
        update, 16, 1, lang, create_string_buffer(info), len(info))
except Exception:
    finish(update, True)
    raise
finish(update, False)
