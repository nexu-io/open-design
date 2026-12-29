"""Build an editable Cycles lighting study from a local GLB, glTF or Blend file."""
import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
from lookdev_materials import apply_manifest


def arguments():
    p = argparse.ArgumentParser(description=__doc__)
    origin = p.add_mutually_exclusive_group(required=True)
    origin.add_argument("--source", type=Path, help="Local .blend, .glb or .gltf")
    origin.add_argument("--demo", action="store_true", help="Use the included enamel canister")
    p.add_argument("--out", required=True, type=Path, help="New or empty output directory")
    p.add_argument("--subject", help="Name of a mesh, parent or collection to frame")
    p.add_argument("--rig", choices=("window", "practical", "studio", "keep"))
    p.add_argument("--keep-camera", action="store_true", help="Render with the source camera and aspect")
    p.add_argument("--angle", default=28., type=float, help="Camera azimuth from the -Y axis, degrees")
    p.add_argument("--elevation", default=16., type=float)
    p.add_argument("--ground", action="store_true", help="Add a matte receiver at the subject's lowest point")
    p.add_argument("--web-glb", action="store_true", help="Also export a self-contained scene.glb for the Three.js viewer")
    p.add_argument("--bake-web-object", action="append", default=[], metavar="NAME",
                   help="Bake a named static mesh's procedural PBR inputs for web export (repeatable)")
    p.add_argument("--web-bake-size", type=int, choices=(256, 512, 1024, 2048), default=1024,
                   help="Pixels per side of each selected mesh's bake atlas")
    p.add_argument("--materials", type=Path, help="Explicit material-slot overrides in JSON")
    p.add_argument("--width", type=int, default=960)
    p.add_argument("--samples", type=int, default=32)
    extra = p.add_mutually_exclusive_group()
    extra.add_argument("--alternate", action="store_true", help="Also render a nearby inspection angle")
    extra.add_argument("--alternate-camera", help="Name of an authored camera for the second render")
    args = p.parse_args(sys.argv[sys.argv.index("--") + 1:])
    if args.width < 64 or args.samples < 1 or abs(args.elevation) >= 89:
        p.error("Use width >= 64, samples >= 1, and elevation between -89 and 89 degrees")
    if args.keep_camera and args.alternate:
        p.error("Choose --alternate-camera NAME to preserve authored framing for both renders")
    if args.bake_web_object and not args.web_glb:
        p.error("--bake-web-object requires --web-glb")
    return args


def load_source(path):
    if path.suffix.lower() == ".blend":
        bpy.ops.wm.open_mainfile(filepath=str(path))
    elif path.suffix.lower() in (".glb", ".gltf"):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(path))
    else:
        raise ValueError("Use a .blend, .glb or .gltf source")


def subject_bounds(scene, name):
    candidates = scene.objects
    if name:
        if name in scene.objects:
            root = scene.objects[name]
            candidates = [root, *root.children_recursive]
        elif name in bpy.data.collections:
            candidates = bpy.data.collections[name].all_objects
        else:
            raise ValueError(f"No object or collection named {name!r}")
    graph = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in candidates:
        if obj.type not in {"MESH", "CURVE", "FONT", "SURFACE"} or obj.hide_render:
            continue
        obj = obj.evaluated_get(graph)
        points.extend(obj.matrix_world @ Vector(p) for p in obj.bound_box)
    if not points:
        raise ValueError("The selected subject has no renderable mesh bounds")
    lo, hi = [Vector([fn(p[k] for p in points) for k in range(3)]) for fn in (min, max)]
    return (lo + hi) / 2, max(hi - lo), lo.z, points


# Each entry describes an emitter the artist can place in a real set.
# Position and rectangular dimensions are relative to the subject's longest side.
RIGS = {
    "window": (
        (0.17, 0.20, 0.25),
        [("Window opening", (-1.7, -.95, 1.4), (1.15, 1.60), 210, (1., .86, .69)),
         ("Sky bounce", (.85, .85, 1.6), (1.8, 1.5), 68, (.66, .81, 1.))]),
    "practical": (
        (.030, .042, .073),
        [("Practical pool", (.8, -.52, .94), (.38, .30), 78, (1., .52, .23)),
         ("Ambient opening", (-1.05, .93, 1.7), (1.75, 1.4), 104, (.39, .64, 1.))]),
    "studio": (
        (.15, .15, .15),
        [("Softbox", (-1.35, -1.25, 1.7), (1.45, 1.1), 190, (1., .94, .88)),
         ("Strip reflection", (1.2, .45, 1.0), (.28, 1.85), 93, (.82, .91, 1.))]),
}


def light_stage(scene, rig, center, size):
    if rig == "keep":
        return
    for obj in scene.objects:
        if obj.type == "LIGHT":
            obj.hide_render = True
    color, lamps = RIGS[rig]
    world = bpy.data.worlds.new("Look development environment")
    world.use_nodes = True
    world.node_tree.nodes.get("Background").inputs["Color"].default_value = (*color, 1.)
    scene.world = world
    for label, position, dimensions, power, tint in lamps:
        data = bpy.data.lights.new(label, "AREA")
        data.shape = "RECTANGLE"
        data.size, data.size_y = [d * size for d in dimensions]
        data.energy, data.color = power * size**2, tint
        obj = bpy.data.objects.new(label, data)
        scene.collection.objects.link(obj)
        obj.location = center + size * Vector(position)
        obj.rotation_euler = (center - obj.location).to_track_quat("-Z", "Y").to_euler()


def frame_camera(cam, center, points, azimuth, elevation, aspect):
    az, el = map(math.radians, (azimuth, elevation))
    back = Vector((math.sin(az)*math.cos(el), -math.cos(az)*math.cos(el), math.sin(el)))
    orientation = (-back).to_track_quat("-Z", "Y")
    right, up = orientation @ Vector((1, 0, 0)), orientation @ Vector((0, 1, 0))
    tan_x = cam.data.sensor_width / (2 * cam.data.lens)
    tan_y = tan_x / aspect
    distance = max((p-center).dot(back) + 1.18 * max(abs((p-center).dot(right))/tan_x,
                   abs((p-center).dot(up))/tan_y) for p in points)
    cam.location, cam.rotation_euler = center + back * distance, orientation.to_euler()
    cam.data.clip_start, cam.data.clip_end = distance * .001, distance * 150


def add_ground(center, z, size):
    bpy.ops.mesh.primitive_plane_add(size=size * 70, location=(center.x, center.y, z - size * .0002))
    obj = bpy.context.object
    obj.name = "Look development ground"
    obj["cinematicReceiver"] = True
    mat = bpy.data.materials.new("Ground • neutral charcoal")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (.055, .061, .067, 1)
    bsdf.inputs["Roughness"].default_value = .52
    obj.data.materials.append(mat)


def main():
    if not bpy.app.background:
        raise RuntimeError("Run this helper in a separate background Blender process")
    args = arguments()
    source = (HERE.parent / "assets/canister.glb" if args.demo else args.source).resolve(strict=True)
    out = args.out.resolve()
    if out.exists() and any(out.iterdir()):
        raise FileExistsError(f"Choose an empty output directory: {out}")
    out.mkdir(parents=True, exist_ok=True)
    load_source(source)
    scene = bpy.context.scene
    alternate_cam = scene.objects.get(args.alternate_camera) if args.alternate_camera else None
    if args.alternate_camera and (not alternate_cam or alternate_cam.type != "CAMERA"):
        raise ValueError(f"No camera named {args.alternate_camera!r} in the source scene")
    center, size, z, points = subject_bounds(scene, args.subject)
    if size <= 0:
        raise ValueError("Subject bounds have zero size")
    if args.materials:
        apply_manifest(args.materials.resolve(strict=True))
    if args.ground:
        add_ground(center, z, size)
    rig = args.rig or ("keep" if source.suffix.lower() == ".blend" else "studio")
    light_stage(scene, rig, center, size)
    render = scene.render
    aspect = (render.resolution_x * render.pixel_aspect_x / (render.resolution_y * render.pixel_aspect_y)
              if args.keep_camera else 1.6)
    if args.keep_camera:
        if not scene.camera:
            raise ValueError("The source has no active camera")
    else:
        data = bpy.data.cameras.new("Look development lens")
        data.lens, data.sensor_fit = 52, "HORIZONTAL"
        cam = bpy.data.objects.new("Look development camera", data)
        scene.collection.objects.link(cam)
        scene.camera = cam
        frame_camera(cam, center, points, args.angle, args.elevation, aspect)
    render.engine = "CYCLES"
    render.resolution_x, render.resolution_y = args.width, max(1, round(args.width / aspect))
    render.pixel_aspect_x = render.pixel_aspect_y = 1
    render.resolution_percentage = 100
    render.use_sequencer = render.use_border = False
    render.image_settings.file_format = "PNG"
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = True
    if rig != "keep":
        scene.view_settings.view_transform = "AgX"
    if source.suffix.lower() == ".blend":
        bpy.ops.file.make_paths_absolute()
    render.filepath = "//hero.png"
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "scene.blend"), relative_remap=False)
    bpy.ops.render.render(write_still=True)
    if args.alternate or alternate_cam:
        if alternate_cam:
            scene.camera = alternate_cam
        else:
            frame_camera(scene.camera, center, points, args.angle + 32, args.elevation, aspect)
        render.filepath = str(out / "alternate.png")
        bpy.ops.render.render(write_still=True)
    if args.web_glb:
        # Export the saved hero camera. Web-only material copies never affect the offline shots.
        from web_stage import export_web_glb
        bpy.ops.wm.open_mainfile(filepath=str(out / "scene.blend"))
        scene = bpy.context.scene
        if args.bake_web_object:
            from web_bake import bake_web_objects
            bake_web_objects(scene, args.bake_web_object, args.web_bake_size)
        export_web_glb(scene, center, size, out / "scene.glb")
    print(f"Rendered {source.name} in {out}")


if __name__ == "__main__":
    main()
