"""Inspect a GLB in eight fixed turntable views with its base color, clay, or both."""
import argparse
import math
from pathlib import Path
import sys
import tempfile

import bpy
from mathutils import Vector
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from inspection_png import read_pixels, write_png


def mesh_points(meshes):
    """Get evaluated geometry in world coordinates, including the current skin pose."""
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in meshes:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        coords = np.empty(3 * len(mesh.vertices), dtype=np.float32)
        mesh.vertices.foreach_get('co', coords)
        matrix = np.asarray(evaluated.matrix_world)
        points.append(coords.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3])
        evaluated.to_mesh_clear()
    if not points or not any(len(part) for part in points):
        raise ValueError('The GLB contains no mesh vertices.')
    return np.concatenate(points)


def connect_input(tree, source, destination):
    if source.is_linked:
        tree.links.new(source.links[0].from_socket, destination)
    else:
        destination.default_value = source.default_value


def show_base_color(material):
    """Keep the imported UVs, texture transforms, vertex colors, factors and opacity."""
    if not material.use_nodes:
        return
    tree = material.node_tree
    for shader in list(tree.nodes):
        if shader.type != 'BSDF_PRINCIPLED' or not shader.outputs[0].is_linked:
            continue
        consumers = [link.to_socket for link in shader.outputs[0].links]
        emission = tree.nodes.new('ShaderNodeEmission')
        connect_input(tree, shader.inputs['Base Color'], emission.inputs['Color'])
        surface = emission.outputs[0]
        alpha = shader.inputs['Alpha']
        if alpha.is_linked or alpha.default_value < 1.0:
            mix = tree.nodes.new('ShaderNodeMixShader')
            connect_input(tree, alpha, mix.inputs[0])
            transparent = tree.nodes.new('ShaderNodeBsdfTransparent')
            tree.links.new(transparent.outputs[0], mix.inputs[1])
            tree.links.new(surface, mix.inputs[2])
            surface = mix.outputs[0]
        for socket in consumers:
            tree.links.new(surface, socket)


def render_sheet(path, rotations, clay=False):
    scene.cycles.samples = 16 if clay else 4
    bpy.context.view_layer.material_override = clay_material if clay else None
    size = scene.render.resolution_x
    grid = np.empty((size * 2, size * 4, 4), dtype=np.float32)
    with tempfile.TemporaryDirectory() as tmp:
        tile = str(Path(tmp) / 'tile.png')
        for index, rotation in enumerate(rotations):
            camera.rotation_euler = rotation.to_euler()
            camera.location = center + rotation @ Vector((0, 0, distance))
            scene.render.filepath = tile
            bpy.ops.render.render(write_still=True)
            x, y = index % 4 * size, (1 - index // 4) * size
            grid[y:y + size, x:x + size] = read_pixels(tile)
    write_png(path, grid)
    return grid


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('in_glb', type=Path)
parser.add_argument('out_png', type=Path)
parser.add_argument('--mode', choices=['textured', 'clay', 'both'], default='textured')
parser.add_argument('--res', type=int, default=384, help='Pixels per square view')
parser.add_argument('--elevation', type=float, default=10.0, help='Camera elevation in degrees')
parser.add_argument('--bg', default='0.93,0.93,0.92', help='Background RGB components in [0, 1]')
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
if args.out_png.suffix.lower() != '.png' or args.res < 4:
    parser.error('Choose a .png output and a tile resolution of at least 4 pixels.')
try:
    bg_rgb = tuple(float(channel) for channel in args.bg.split(','))
except ValueError:
    parser.error('--bg expects three numbers in [0, 1].')
if len(bg_rgb) != 3 or not all(0 <= value <= 1 for value in bg_rgb) or not math.isfinite(args.elevation):
    parser.error('Use finite camera elevation and three background components in [0, 1].')

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(args.in_glb.resolve()))
scene = bpy.context.scene
for obj in list(scene.objects):
    if obj.type == 'LIGHT':
        bpy.data.objects.remove(obj, do_unlink=True)
points = mesh_points([obj for obj in scene.objects if obj.type == 'MESH'])
center = Vector((points.min(axis=0) + points.max(axis=0)) / 2)
points -= np.asarray(center)
elevation = math.radians(args.elevation)
rotations = []
half_extent = 0.0
for degree in range(0, 360, 45):
    azimuth = math.radians(degree)
    toward_camera = Vector((math.sin(azimuth) * math.cos(elevation),
                            math.cos(azimuth) * math.cos(elevation), math.sin(elevation)))
    rotation = (-toward_camera).to_track_quat('-Z', 'Y')
    rotations.append(rotation)
    # Fit the most demanding angle once so a wide or asymmetric asset keeps one scale throughout.
    projected = points @ np.asarray(rotation.to_matrix())[:, :2]
    half_extent = max(half_extent, float(np.abs(projected).max()))

distance = max(float(np.linalg.norm(points, axis=1).max()) * 3, 0.01)
camera_data = bpy.data.cameras.new('Inspection camera')
camera_data.type = 'ORTHO'
camera_data.ortho_scale = max(2.12 * half_extent, 1e-5)
camera_data.clip_start = distance / 100
camera_data.clip_end = distance * 2
camera = bpy.data.objects.new('Inspection camera', camera_data)
scene.collection.objects.link(camera)
scene.camera = camera

scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.render.resolution_x = scene.render.resolution_y = args.res
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGB'
scene.view_settings.view_transform = 'Standard'
scene.world = bpy.data.worlds.new('Inspection studio')
scene.world.use_nodes = True
world = scene.world.node_tree
background = world.nodes.get('Background')
illumination = world.nodes.new('ShaderNodeMixRGB')
illumination.inputs[1].default_value = (0.16, 0.18, 0.21, 1)
illumination.inputs[2].default_value = (*bg_rgb, 1)
world.links.new(world.nodes.new('ShaderNodeLightPath').outputs['Is Camera Ray'], illumination.inputs[0])
world.links.new(illumination.outputs[0], background.inputs['Color'])

for name, direction, energy in [('Key', (-2.2, -2.4, -2.8), 1.55), ('Rim', (2.4, 2.2, -1.8), 0.75),
                                ('Fill', (1.8, -2.2, -0.6), 0.35)]:
    lamp = bpy.data.lights.new(name, 'SUN')
    lamp.energy = energy
    light = bpy.data.objects.new(name, lamp)
    light.rotation_euler = Vector(direction).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(light)

for mat in list(bpy.data.materials):
    show_base_color(mat)
clay_material = bpy.data.materials.new('Inspection clay')
clay_material.use_nodes = True
bsdf = clay_material.node_tree.nodes.get('Principled BSDF')
bsdf.inputs['Base Color'].default_value = (0.46, 0.48, 0.52, 1)
bsdf.inputs['Roughness'].default_value = 0.62

output = args.out_png.resolve()
output.parent.mkdir(parents=True, exist_ok=True)
if args.mode == 'both':
    color = render_sheet(output.with_name(output.stem + '_textured.png'), rotations)
    clay = render_sheet(output.with_name(output.stem + '_clay.png'), rotations, clay=True)
    write_png(output, np.concatenate([clay, color]))
else:
    render_sheet(output, rotations, clay=args.mode == 'clay')
print(f'Rendered {args.mode} inspection to {output}')
