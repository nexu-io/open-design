"""Append a replacement base-color atlas while preserving the original embedded GLB data."""
import json
import os
import struct
import tempfile
from pathlib import Path
from typing import NamedTuple


class OverlaySource(NamedTuple):
    document: dict
    binary: bytes
    texture_slot: dict
    image: bytes


def read_overlay_source(path):
    blob = Path(path).read_bytes()
    if len(blob) < 28 or struct.unpack_from('<4sII', blob) != (b'glTF', 2, len(blob)):
        raise ValueError('Overlay requires a valid GLB 2.0 file')
    size, kind = struct.unpack_from('<I4s', blob, 12)
    offset = 20 + size
    if kind != b'JSON' or offset + 8 > len(blob):
        raise ValueError('Expected a glTF JSON chunk')
    doc = json.loads(blob[20:offset])
    size, kind = struct.unpack_from('<I4s', blob, offset)
    if kind != b'BIN\0' or offset + 8 + size != len(blob):
        raise ValueError('Expected one embedded BIN chunk')
    buf = blob[offset + 8:]
    if len(doc['buffers']) != 1 or 'uri' in doc['buffers'][0] or any('uri' in im for im in doc.get('images', [])):
        raise ValueError('Overlay requires embedded buffers and images')
    if len(doc['scenes']) != 1 or doc.get('skins') or doc.get('animations'):
        raise ValueError('Overlay supports a single static scene')
    geometry_nodes = [node['mesh'] for node in doc['nodes'] if 'mesh' in node]
    if len(set(geometry_nodes)) != len(geometry_nodes) or any('EXT_mesh_gpu_instancing' in node.get('extensions', {}) for node in doc['nodes']):
        raise ValueError('Instanced meshes are not supported by overlay')
    primitives = [p for mesh in doc['meshes'] for p in mesh['primitives']]
    if any('KHR_materials_variants' in p.get('extensions', {}) for p in primitives):
        raise ValueError('Material variants require independent base-color atlases')
    if any(p.get('mode', 4) != 4 or p.get('targets') or 'TEXCOORD_0' not in p['attributes'] for p in primitives):
        raise ValueError('Overlay requires static triangles with a UV atlas on TEXCOORD_0')
    if any('COLOR_0' in p['attributes'] for p in primitives):
        raise ValueError('Overlay requires base color without a vertex-color multiplier')
    material_ids = {p.get('material') for p in primitives}
    if len(material_ids) != 1 or None in material_ids:
        raise ValueError('Overlay requires one shared base-color material')
    material = doc['materials'][material_ids.pop()]
    pbr = material.get('pbrMetallicRoughness', {})
    if pbr.get('baseColorFactor', [1, 1, 1, 1])[:3] != [1, 1, 1]:
        raise ValueError('Overlay requires an untinted base-color atlas')
    slot = pbr.get('baseColorTexture')
    if not slot or slot.get('texCoord', 0) != 0 or slot.get('extensions'):
        raise ValueError('Expected a base-color texture on untransformed TEXCOORD_0')
    texture = doc['textures'][slot['index']]
    if 'source' not in texture or texture.get('extensions'):
        raise ValueError('Overlay supports embedded PNG or JPEG base-color textures')
    image = doc['images'][texture['source']]
    if image.get('mimeType') not in ('image/png', 'image/jpeg') or 'bufferView' not in image:
        raise ValueError('Expected an embedded PNG or JPEG base-color atlas')
    view = doc['bufferViews'][image['bufferView']]
    start = view.get('byteOffset', 0)
    original_image = buf[start:start + view['byteLength']]
    return OverlaySource(doc, buf, slot, original_image)


def write_overlay(path, source, png):
    doc, buf, slot, _ = source
    doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(buf), 'byteLength': len(png)})
    doc['images'].append({'name': 'Fused base color', 'mimeType': 'image/png', 'bufferView': len(doc['bufferViews']) - 1})
    # An existing texture can feed other material channels. Leave it and its image intact.
    doc['textures'].append({**doc['textures'][slot['index']], 'source': len(doc['images']) - 1})
    slot['index'] = len(doc['textures']) - 1
    data = buf + png
    doc['buffers'][0]['byteLength'] = len(data)
    data += b'\0' * (-len(data) % 4)
    meta = json.dumps(doc, separators=(',', ':')).encode()
    meta += b' ' * (-len(meta) % 4)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        stage = Path(tmp.name)
        try:
            tmp.write(struct.pack('<4sIII4s', b'glTF', 2, 28 + len(meta) + len(data), len(meta), b'JSON'))
            tmp.write(meta)
            tmp.write(struct.pack('<I4s', len(data), b'BIN\0'))
            tmp.write(data)
            tmp.close()
            os.link(stage, path)
        finally:
            stage.unlink(missing_ok=True)
