"""Set Explorer display strings and icons in the pinned Windows Electron executable."""
from ctypes import WINFUNCTYPE, WinDLL, WinError, get_last_error, create_string_buffer, string_at
from ctypes.wintypes import BOOL, DWORD, HANDLE, LPCWSTR, LPVOID, WORD
from struct import pack, unpack_from
import sys
from windows_icons import GROUP, ICON, resources, verify

path, display = sys.argv[1:]
kernel = WinDLL("kernel32", use_last_error=True)


def api(name, result, *args):
    fn = getattr(kernel, name)
    fn.restype, fn.argtypes = result, args

    def checked(*values):
        value = fn(*values)
        if not value:
            raise WinError(get_last_error())
        return value
    return checked


def align(offset):
    return (offset + 3) & ~3


def rename_strings(raw, changed):
    # VERSIONINFO is a tree of DWORD-aligned blocks. Keep the fixed version,
    # translations, copyright and every other field byte-for-byte.
    length, count, kind = unpack_from("<HHH", raw)
    end = 6
    while raw[end:end + 2] != b"\0\0":
        end += 2
        if end >= length:
            raise ValueError("Invalid VERSIONINFO key")
    key = raw[6:end].decode("utf-16le")
    start = align(end + 2)
    if key in ("FileDescription", "ProductName"):
        value = (display + "\0").encode("utf-16le")
        changed.add(key)
        return pack("<HH", start + len(value), len(value) // 2) + raw[4:start] + value
    offset = align(start + count * (2 if kind else 1))
    data = raw[:min(offset, length)]
    while offset < length:
        size, = unpack_from("<H", raw, offset)
        if size < 6 or offset + size > length:
            raise ValueError("Invalid VERSIONINFO child")
        data += b"\0" * (-len(data) % 4) + rename_strings(raw[offset:offset + size], changed)
        offset += align(size)
    return pack("<H", len(data)) + data[2:]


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
# Replace the existing group under its original ID and language. Windows
# uses the first group for Explorer and shortcuts with icon index zero.
groups = []
name_callback = WINFUNCTYPE(BOOL, HANDLE, LPVOID, LPVOID, LPVOID)
collect_name = name_callback(lambda _h, _t, name, _p: groups.append(name) or True)
api("EnumResourceNamesW", BOOL, HANDLE, LPVOID, name_callback, LPVOID)(module, GROUP, collect_name, None)
group_id, = groups
if group_id > 65535:
    raise ValueError("Expected a numeric Electron icon group")
languages.clear()
api("EnumResourceLanguagesW", BOOL, HANDLE, LPVOID, LPVOID, callback, LPVOID)(module, GROUP, group_id, collect, None)
icon_lang, = languages
if display == "--verify-icons":
    def read(kind, number):
        entry = api("FindResourceW", HANDLE, HANDLE, LPVOID, LPVOID)(module, number, kind)
        data = api("LoadResource", HANDLE, HANDLE, HANDLE)(module, entry)
        length = api("SizeofResource", DWORD, HANDLE, HANDLE)(module, entry)
        return string_at(api("LockResource", LPVOID, HANDLE)(data), length)

    verify(read, group_id)
    sys.exit(0)
api("FreeLibrary", BOOL, HANDLE)(module)
group, images = resources()
changed = set()
info = rename_strings(raw, changed)
if changed != {"FileDescription", "ProductName"}:
    raise ValueError("Missing Explorer display strings")
update = api("BeginUpdateResourceW", HANDLE, LPCWSTR, BOOL)(path, False)
finish = api("EndUpdateResourceW", BOOL, HANDLE, BOOL)
try:
    write = api("UpdateResourceW", BOOL, HANDLE, LPVOID, LPVOID, WORD, LPVOID, DWORD)
    write(update, 16, 1, lang, create_string_buffer(info), len(info))
    for number, image in images.items():
        write(update, ICON, number, icon_lang, create_string_buffer(image), len(image))
    write(update, GROUP, group_id, icon_lang, create_string_buffer(group), len(group))
except Exception:
    finish(update, True)
    raise
finish(update, False)
