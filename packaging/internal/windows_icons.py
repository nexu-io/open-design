"""Translate an ICO directory into Windows group and image resources."""
from pathlib import Path
from struct import pack, unpack_from

ICON, GROUP = 3, 14


def resources():
    ico = Path(__file__).with_name("icons").joinpath("icon.ico").read_bytes()
    reserved, kind, count = unpack_from("<HHH", ico)
    if (reserved, kind, count) != (0, 1, 6):
        raise ValueError("Unexpected OpenDesign icon directory")
    group = ico[:6]
    images = {}
    for index, size in enumerate((16, 32, 48, 64, 128, 256)):
        start = 6 + index * 16
        width, height, length, offset = unpack_from("<BB6xII", ico, start)
        image = ico[offset:offset + length]
        if (width or 256, height or 256) != (size, size) or not length or len(image) != length:
            raise ValueError("Invalid OpenDesign icon frame")
        images[index + 1] = image
        group += ico[start:start + 12] + pack("<H", index + 1)
    return group, images


def verify(read, group_id):
    """Reconstruct the ICO from the installed EXE without using the writer."""
    from hashlib import sha256

    group = read(GROUP, group_id)
    count, = unpack_from("<H", group, 4)
    directory = group[:6]
    data = b""
    for index in range(count):
        entry = group[6 + index * 14:20 + index * 14]
        number, = unpack_from("<H", entry, 12)
        directory += entry[:12] + pack("<I", 6 + 16 * count + len(data))
        data += read(ICON, number)
    actual = directory + data
    if actual != Path(__file__).with_name("icons").joinpath("icon.ico").read_bytes():
        raise ValueError("Installed Windows icon differs from the source ICO")
    print(f"Installed EXE matches all {count} ICO frames SHA256 {sha256(actual).hexdigest()}")
