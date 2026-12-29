"""Render square clay and silhouette guides in the texture projector's camera frame."""
import argparse
import json
import math
from pathlib import Path
import sys
import tempfile

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from projection_frame import load_projection_mesh
from inspection_png import read_pixels, write_png


DIRECTIONS = {'front': (0, 1, 0), 'back': (0, -1, 0), 'right': (1, 0, 0), 'left': (-1, 0, 0)}

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('in_glb', type=Path)
parser.add_argument('out_dir', type=Path)
parser.add_argument('--views', default='back', help='Comma-separated subset of front, back, left, right')
parser.add_argument('--ortho-scale', type=float, default=1.25)
parser.add_argument('--center-z', type=float, default=0.5)
parser.add_argument('--size', type=int, default=1024)
parser.add_argument('--yaw', type=float, default=0)
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
views = [view.strip().lower() for view in args.views.split(',')]
if any(view not in DIRECTIONS for view in views):
    parser.error('Choose one or more comma-separated views from front, back, left and right.')
if not all(math.isfinite(value) for value in (args.yaw, args.ortho_scale, args.center_z)):
    parser.error('Camera parameters must be finite.')
if args.ortho_scale <= 0 or args.size < 4:
    parser.error('Use a positive orthographic scale and a size of at least 4 pixels.')

source = args.in_glb.resolve()
out_dir = args.out_dir.resolve()
mesh = load_projection_mesh(source, args.yaw, True)
clay = bpy.data.materials.new('Guide clay')
clay.use_nodes = True
bsdf = clay.node_tree.nodes.get('Principled BSDF')
bsdf.inputs['Base Color'].default_value = (0.48, 0.48, 0.5, 1)
bsdf.inputs['Roughness'].default_value = 0.85
mesh.data.materials.clear()
mesh.data.materials.append(clay)

scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 16
scene.render.resolution_x = scene.render.resolution_y = args.size
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.film_transparent = True
scene.view_settings.view_transform = 'Standard'
scene.world = bpy.data.worlds.new('Guide studio')
scene.world.use_nodes = True
scene.world.node_tree.nodes.get('Background').inputs['Strength'].default_value = 0.55

for name, direction, energy in [('Key', (-2, 3, -3), 1.9), ('Fill', (2, -3, -2), 1.2)]:
    lamp = bpy.data.lights.new(name, type='SUN')
    lamp.energy = energy
    light = bpy.data.objects.new(name, lamp)
    light.rotation_euler = Vector(direction).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(light)

target = Vector((0, 0, args.center_z))
distance = max((vertex.co - target).length for vertex in mesh.data.vertices) + 1
camera_data = bpy.data.cameras.new('Guide camera')
camera_data.type = 'ORTHO'
camera_data.ortho_scale = args.ortho_scale
camera_data.clip_end = 2 * distance
camera = bpy.data.objects.new('Guide camera', camera_data)
scene.collection.objects.link(camera)
scene.camera = camera
out_dir.mkdir(parents=True, exist_ok=True)
meta = dict(source_glb=str(source), ortho_scale=args.ortho_scale, center_z=args.center_z,
            yaw=args.yaw, fit_height=True, size=args.size, views={})
with tempfile.TemporaryDirectory() as temporary:
    tile = Path(temporary) / 'guide.png'
    for name in views:
        direction = Vector(DIRECTIONS[name])
        camera.location = target + direction * distance
        camera.rotation_euler = (-direction).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = str(tile)
        bpy.ops.render.render(write_still=True)
        pixels = read_pixels(tile)
        coverage = pixels[:, :, 3:4].copy()
        # Use coverage from the same render. Mask and clay share every antialiased edge.
        pixels[:, :, :3] = pixels[:, :, :3] * coverage + (1 - coverage)
        pixels[:, :, 3] = 1
        clay_path = out_dir / f'{source.stem}_{name}_clay.png'
        write_png(clay_path, pixels)
        pixels[:, :, :3] = 1 - coverage
        mask_path = out_dir / f'{source.stem}_{name}_mask.png'
        write_png(mask_path, pixels)
        meta['views'][name] = dict(clay=str(clay_path), mask=str(mask_path), cam_pos=list(camera.location))

metadata = out_dir / f'{source.stem}_camera_meta.json'
metadata.write_text(json.dumps(meta, indent=2) + '\n', encoding='utf-8')
print(f'Rendered {", ".join(views)} guides and camera metadata to {out_dir}')
