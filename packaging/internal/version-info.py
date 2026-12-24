"""Set Explorer display strings and icons in the pinned Windows Electron executable."""
from ctypes import WINFUNCTYPE, WinDLL, WinError, get_last_error, create_string_buffer, string_at
from ctypes import c_wchar_p, wstring_at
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


load = api("LoadLibraryExW", HANDLE, LPCWSTR, HANDLE, DWORD)
free = api("FreeLibrary", BOOL, HANDLE)
name_callback = WINFUNCTYPE(BOOL, HANDLE, LPVOID, LPVOID, LPVOID)
lang_callback = WINFUNCTYPE(BOOL, HANDLE, LPVOID, LPVOID, WORD, LPVOID)
enum_names = api("EnumResourceNamesW", BOOL, HANDLE, LPVOID, name_callback, LPVOID)
enum_languages = api("EnumResourceLanguagesW", BOOL, HANDLE, LPVOID, LPVOID, lang_callback, LPVOID)


def identifier(name):
    return c_wchar_p(name) if isinstance(name, str) else name


def languages(module, kind, name):
    result = []
    collect = lang_callback(lambda _h, _t, _n, lang, _p: result.append(lang) or True)
    enum_languages(module, kind, identifier(name), collect, None)
    return result


def icon_keys(module):
    # Named entries are valid only during the callback. Copy them before enumeration continues.
    keys = set()
    for kind in (GROUP, ICON):
        names = []
        def collect(_h, _t, name, _p):
            name = name or 0
            names.append(wstring_at(name) if name > 65535 else name)
            return True

        enum_names(module, kind, name_callback(collect), None)
        for name in names:
            for lang in languages(module, kind, name):
                keys.add((kind, name, lang))
    return keys


def read(module, kind, number):
    entry = api("FindResourceW", HANDLE, HANDLE, LPVOID, LPVOID)(module, number, kind)
    data = api("LoadResource", HANDLE, HANDLE, HANDLE)(module, entry)
    length = api("SizeofResource", DWORD, HANDLE, HANDLE)(module, entry)
    return string_at(api("LockResource", LPVOID, HANDLE)(data), length)


group, images = resources()


def verify_icons():
    module = load(path, None, 2)
    try:
        lang, = languages(module, 16, 1)
        expected = {(GROUP, group_id, lang)} | {(ICON, number, lang) for number in images}
        if icon_keys(module) != expected or read(module, GROUP, group_id) != group:
            raise ValueError("Unexpected icon resources or languages in the executable")
        verify(lambda kind, number: read(module, kind, number), group_id)
    finally:
        free(module)


module = load(path, None, 2)
try:
    original = icon_keys(module)
    # Keep Electron's primary numeric group ID for callers that reference it directly.
    group_id = min((name for kind, name, _ in original if kind == GROUP and isinstance(name, int)), default=1)
    lang, = languages(module, 16, 1)
    raw = read(module, 16, 1)
finally:
    free(module)
if display == "--verify-icons":
    verify_icons()
    sys.exit(0)

changed = set()
info = rename_strings(raw, changed)
if changed != {"FileDescription", "ProductName"}:
    raise ValueError("Missing Explorer display strings")
update = api("BeginUpdateResourceW", HANDLE, LPCWSTR, BOOL)(path, False)
finish = api("EndUpdateResourceW", BOOL, HANDLE, BOOL)
try:
    write = api("UpdateResourceW", BOOL, HANDLE, LPVOID, LPVOID, WORD, LPVOID, DWORD)
    write(update, 16, 1, lang, create_string_buffer(info), len(info))
    for kind, name, language in original:
        write(update, kind, identifier(name), language, None, 0)
    for number, image in images.items():
        write(update, ICON, number, lang, create_string_buffer(image), len(image))
    write(update, GROUP, group_id, lang, create_string_buffer(group), len(group))
except Exception:
    finish(update, True)
    raise
finish(update, False)
verify_icons()
