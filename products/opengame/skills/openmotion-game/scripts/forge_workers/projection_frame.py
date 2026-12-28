"""Shared Blender-space frame for orthographic guides and texture projection."""
import math

import bpy
import numpy as np
from mathutils import Matrix, Vector


def load_projection_mesh(path, yaw, fit_height):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']
    if not meshes:
        raise ValueError(f'No mesh found in {path}')
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')
    for mesh in meshes:
        mesh.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    mesh = bpy.context.view_layer.objects.active
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for obj in list(bpy.data.objects):
        if obj != mesh:
            bpy.data.objects.remove(obj, do_unlink=True)

    if yaw or fit_height:
        transform = Matrix.Rotation(math.radians(yaw), 4, 'Z')
        if fit_height:
            coords = np.empty(len(mesh.data.vertices) * 3, dtype=np.float32)
            mesh.data.vertices.foreach_get('co', coords)
            xyz = np.einsum('ij,nj->ni', np.asarray(transform)[:3, :3], coords.reshape(-1, 3))
            low, high = xyz.min(axis=0), xyz.max(axis=0)
            height = high[2] - low[2]
            if height <= 0:
                raise ValueError('Cannot fit a mesh with zero height')
            anchor = Vector(((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]))
            transform = Matrix.Scale(1 / height, 4) @ Matrix.Translation(-anchor) @ transform
        mesh.data.transform(transform)
        mesh.data.update()
    return mesh
