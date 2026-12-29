"""Carry the hero camera, orbit scale and rectangular emitters across the glTF boundary."""
import json
import math

import bpy
from mathutils import Quaternion, Vector


def export_world(scene, output):
    """Sample the authored World radiance without foreground geometry or display transforms."""
    if not scene.world:
        return
    probe = bpy.data.scenes.new("Interactive environment capture")
    camera = bpy.data.cameras.new("Environment panorama")
    eye = bpy.data.objects.new("Environment panorama", camera)
    try:
        probe.world = scene.world
        probe.collection.objects.link(eye)
        camera.type, camera.panorama_type = "PANO", "EQUIRECTANGULAR"
        # Three.js equirectangular maps center +X and put +Z to image right.
        eye.rotation_euler = Vector((1, 0, 0)).to_track_quat("-Z", "Y").to_euler()
        probe.camera = eye
        probe.render.engine = "CYCLES"
        probe.cycles.samples = 1
        probe.cycles.use_denoising = False
        probe.render.resolution_x, probe.render.resolution_y = 512, 256
        probe.render.resolution_percentage = 100
        probe.render.image_settings.file_format = "HDR"
        probe.render.image_settings.color_mode = "RGB"
        probe.render.filepath = str(output)
        bpy.ops.render.render(scene=probe.name, write_still=True)
    finally:
        bpy.data.scenes.remove(probe)
        bpy.data.objects.remove(eye, do_unlink=True)
        bpy.data.cameras.remove(camera)


def export_web_glb(scene, center, size, output):
    # glTF uses +Y up. Area lights emit down local -Z in Blender and Three.js.
    basis = Quaternion((1, 0, 0), -math.pi / 2)
    areas = []
    graph = bpy.context.evaluated_depsgraph_get()
    for inst in graph.object_instances:
        obj = inst.object
        if obj.type != "LIGHT" or obj.hide_render or obj.data.type != "AREA":
            continue
        data = obj.data
        pos, rot, scale = inst.matrix_world.decompose()
        width = data.size * abs(scale.x)
        height = (data.size_y if data.shape in {"RECTANGLE", "ELLIPSE"} else data.size) * abs(scale.y)
        if data.shape in {"DISK", "ELLIPSE"}:
            width *= math.sqrt(math.pi / 4)
            height *= math.sqrt(math.pi / 4)
        if width * height <= 0:
            continue
        orient = basis @ rot
        radiance = data.energy / math.pi
        if data.normalize:
            radiance /= width * height
        areas.append({
            "position": list(basis @ pos), "rotation": [orient.x, orient.y, orient.z, orient.w],
            "rgb": list(data.color), "width": width, "height": height, "radiance": radiance,
        })
    # The offline .blend is saved before this portable metadata is added.
    scene["cinematicStageJSON"] = json.dumps({
        "center": list(basis @ center), "size": size, "areas": areas,
        "exposure": 2 ** scene.view_settings.exposure,
    })
    scene.camera["cinematicActiveCamera"] = True
    result = bpy.ops.export_scene.gltf(
        filepath=str(output), export_format="GLB", use_active_scene=True, use_renderable=True,
        export_cameras=True, export_lights=True, export_extras=True, export_import_convert_lighting_mode="COMPAT",
    )
    if result != {"FINISHED"}:
        raise RuntimeError(f"Could not export the interactive scene: {result}")
    export_world(scene, output.with_suffix(".world.hdr"))
