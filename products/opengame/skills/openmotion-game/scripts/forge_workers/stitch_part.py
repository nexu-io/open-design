"""Replace one static mesh extremity across a fitted, bounded, single-loop collar."""
import argparse
from collections import defaultdict
import json
import os
from pathlib import Path
import struct
import sys
import tempfile

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree


def require(condition, message):
    if not condition:
        raise ValueError(message)


def vector(value, name):
    v = np.asarray(value, dtype=float)
    require(v.shape == (3,) and np.isfinite(v).all(), f"{name} must be a finite 3D point")
    return Vector(v)


def positive(value, name):
    v = float(value)
    require(np.isfinite(v) and v > 0, f"{name} must be positive and finite")
    return v


def similarity(landmarks, max_error):
    target = np.asarray(landmarks["base"], dtype=float)
    donor = np.asarray(landmarks["patch"], dtype=float)
    require(target.ndim == 2 and target.shape[1:] == (3,) and target.shape == donor.shape
            and len(target) >= 3 and np.isfinite(target).all() and np.isfinite(donor).all(),
            "Use at least three matching, finite base/patch landmarks")
    a, b = donor - donor.mean(0), target - target.mean(0)
    for points in (a, b):
        sv = np.linalg.svd(points, compute_uv=False)
        require(sv[0] > 0 and sv[1] > .001 * sv[0], "Landmarks must not be collinear")
    u, singular, vt = np.linalg.svd(b.T @ a)
    parity = np.array([1., 1., np.linalg.det(u @ vt)])
    rot = (u * parity) @ vt
    scale = np.dot(singular, parity) / np.square(a).sum()
    require(scale > 0, "Could not fit a positive similarity scale")
    linear = scale * rot
    translation = target.mean(0) - linear @ donor.mean(0)
    matrix = np.eye(4)
    matrix[:3, :3], matrix[:3, 3] = linear, translation
    error = float(np.max(np.linalg.norm(donor @ linear.T + translation - target, axis=1)))
    require(error <= max_error, f"Landmark residual {error:.6g} exceeds tolerance {max_error:.6g}")
    return Matrix(matrix), error


def check_source(path, allow_rig=False):
    with path.open("rb") as stream:
        header = stream.read(20)
        require(len(header) == 20, f"Incomplete GLB header in {path.name}")
        magic, version, total, size, kind = struct.unpack("<4sIII4s", header)
        require((magic, version, total, kind) == (b"glTF", 2, path.stat().st_size, b"JSON"),
                f"Expected GLB 2.0 in {path.name}")
        doc = json.loads(stream.read(size))
    require(len(doc.get("scenes", [])) == 1, "Part stitching requires a single scene")
    if allow_rig:
        require(len(doc.get("skins", [])) == 1, "base_bone requires one existing skin")
    else:
        require(not doc.get("skins") and not doc.get("animations"),
                "Part stitching requires a static scene unless base_bone is set on the base")

    require(not any("uri" in entry for entry in doc.get("buffers", []) + doc.get("images", [])),
            "Use a self-contained GLB with embedded textures")
    require(not any("extensions" in n and "EXT_mesh_gpu_instancing" in n["extensions"]
                    for n in doc.get("nodes", [])), "GPU instances are unsupported")
    require("KHR_materials_variants" not in doc.get("extensionsUsed", []),
            "Material variants are unsupported by the stitch round trip")
    for mesh in doc.get("meshes", []):
        for p in mesh["primitives"]:
            require(p.get("mode", 4) == 4 and not p.get("targets")
                    and (allow_rig or not any(k.startswith(("JOINTS_", "WEIGHTS_")) for k in p["attributes"])),
                    "Part stitching requires static triangles without morphs or skinning")


def load_mesh(path, name):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(path), merge_vertices=True)
    bpy.context.view_layer.update()
    imported = set(bpy.context.scene.objects) - before
    meshes = [o for o in imported if o.type == "MESH"]
    if name:
        # Blender appends a numeric suffix when base and donor use the same node name.
        exact = [o for o in meshes if o.name == name]
        meshes = exact or [o for o in meshes if o.name.rpartition(".")[0] == name
                           and o.name.rpartition(".")[2].isdigit()]
    require(len(meshes) == 1, f"Select exactly one mesh in {path.name} with its object name")
    obj = meshes[0]
    require(obj.data.users == 1 and obj.matrix_world.to_3x3().determinant() > 0,
            "The selected mesh must have a unique, non-mirrored transform")
    return obj, imported


def ordered_ring(edges):
    adjacent = defaultdict(list)
    for edge in edges:
        a, b = edge.verts
        adjacent[a].append(b)
        adjacent[b].append(a)
    require(len(adjacent) >= 3 and all(len(v) == 2 for v in adjacent.values()),
            "Collar must intersect one complete non-branching closed contour inside its radius")
    first = next(iter(adjacent))
    ring = [first]
    previous, cursor = first, adjacent[first][0]
    while cursor != first:
        ring.append(cursor)
        neighbors = adjacent[cursor]
        previous, cursor = cursor, neighbors[0] if neighbors[1] == previous else neighbors[1]
    require(len(ring) == len(adjacent), "Collar contains multiple contours; reduce its radius or reposition it")
    return ring


def local_cut(bm, center, axis, radius, eps):
    def radial(p):
        delta = p - center
        return (delta - axis * delta.dot(axis)).length

    dist = {v: (v.co - center).dot(axis) for v in bm.verts}
    geom = set()
    for face in bm.faces:
        heights = [dist[v] for v in face.verts]
        if min(heights) > eps or max(heights) < -eps:
            continue
        hits = [v.co for v in face.verts if abs(dist[v]) <= eps]
        for edge in face.edges:
            a, b = edge.verts
            if (dist[a] < -eps and dist[b] > eps) or (dist[b] < -eps and dist[a] > eps):
                hits.append(a.co.lerp(b.co, dist[a] / (dist[a] - dist[b])))
        if not hits:
            continue
        radii = [radial(p) for p in hits]
        if min(radii) > radius:
            if len(hits) == 2:
                segment = hits[1] - hits[0]
                if segment.length_squared:
                    t = max(0., min(1., (center-hits[0]).dot(segment)/segment.length_squared))
                    require(radial(hits[0]+t*segment) > radius,
                            "A second surface spans the collar boundary; reposition the cut")
            continue
        require(max(radii) < radius - eps, "Collar crosses its radial boundary; enclose the entire cut ring")
        require(max(map(abs, heights)) > eps, "Cut coincides with a surface; move the collar plane")
        geom.add(face)
        geom.update(face.verts)
        geom.update(face.edges)
    require(geom, "No local section at this collar plane and radius")
    bmesh.ops.bisect_plane(bm, geom=list(geom), dist=eps, plane_co=center, plane_no=axis)
    local = [v for v in bm.verts if abs((v.co-center).dot(axis)) <= 2*eps and radial(v.co) < radius]
    if local:
        # glTF splits vertices at some UV and normal seams. Weld only cut vertices.
        bmesh.ops.remove_doubles(bm, verts=local, dist=2*eps)
    cut = set()
    for edge in bm.edges:
        if not all(abs((v.co-center).dot(axis)) <= 2*eps and radial(v.co) < radius for v in edge.verts):
            continue
        heights = [(f.calc_center_median()-center).dot(axis) for f in edge.link_faces]
        if min(heights, default=0) < 0 < max(heights, default=0):
            require(len(heights) == 2, "Non-manifold collar edge")
            cut.add(edge)
    ordered_ring(cut)
    return cut


def distal_faces(bm, cut, center, axis):
    # Shared geometric edges on separate glTF primitives may use different vertex
    # indices. Traverse those boundaries without welding the untouched surface.
    seams = defaultdict(list)
    def key(edge):
        return tuple(sorted(tuple(v.co) for v in edge.verts))
    for edge in bm.edges:
        if edge.is_boundary:
            seams[key(edge)].append(edge)
    high, low = set(), set()
    for edge in cut:
        for face in edge.link_faces:
            (high if (face.calc_center_median()-center).dot(axis) > 0 else low).add(face)
    attached = set(high)
    queue = list(high)
    while queue:
        for edge in queue.pop().edges:
            if edge in cut:
                continue
            links = edge.link_faces
            if edge.is_boundary:
                group = seams[key(edge)]
                require(len(group) <= 2, "Ambiguous coincident edges on distal piece")
                links = [f for e in group for f in e.link_faces]
            for face in links:
                require(face not in low, "Cut does not isolate a terminal part with one attachment")
                if face not in attached:
                    attached.add(face)
                    queue.append(face)
    return attached


TAG = "_forge_part_collar"
DONOR_FACE = "_forge_part_donor_face"


def prepare(obj, transform, center, axis, radius, eps, donor, preview=False):
    bm = bmesh.new()
    try:
        bm.from_mesh(obj.data)
        bm.transform(transform)
        require(not bm.verts.layers.int.get(TAG) and not bm.faces.layers.int.get(DONOR_FACE),
                "Reserved stitch attribute already exists")
        cut = local_cut(bm, center, axis, radius, eps)
        attached = distal_faces(bm, cut, center, axis)
        remove = set(bm.faces) - attached if donor else attached
        require(remove and len(remove) < len(bm.faces), "Empty kept or removed surface")
        count = len(remove)
        if preview:
            obj.data.materials.clear()
            for name, color in (("Retain", (.32, .32, .32, 1.)), ("Replace", (1., .16, .015, 1.))):
                material = bpy.data.materials.new(name)
                material.use_nodes = True
                shader = material.node_tree.nodes.get("Principled BSDF")
                shader.inputs["Base Color"].default_value = color
                shader.inputs["Roughness"].default_value = .82
                obj.data.materials.append(material)
            for face in bm.faces:
                face.material_index = int(face in remove)
            bm.to_mesh(obj.data)
            return count
        tag = bm.verts.layers.int.new(TAG)
        for e in cut:
            for v in e.verts:
                v[tag] = 2 if donor else 1
        bmesh.ops.delete(bm, geom=list(remove), context="FACES")
        require(all(e.is_valid and e.is_boundary for e in cut), "Clipping did not produce an open collar")
        if donor:
            origin = bm.faces.layers.int.new(DONOR_FACE)
            for face in bm.faces:
                face[origin] = 1
        bm.to_mesh(obj.data)
        return count
    finally:
        bm.free()


def directed_ring(bm, tag, value, reverse):
    edges = [e for e in bm.edges if e.is_boundary and all(v[tag] == value for v in e.verts)]
    ring = ordered_ring(edges)
    first, second = ring[:2]
    loop = bm.edges.get((first, second)).link_loops[0]
    if (loop.vert == first) == reverse:
        ring.reverse()
    return ring


def perimeter(ring):
    d = np.array([(p.co-ring[(i+1) % len(ring)].co).length for i,p in enumerate(ring)])
    require(d.min() > 0, "Degenerate collar edge")
    return np.concatenate(([0.], np.cumsum(d)/d.sum()))


def band_attributes(face, base_edge, base_face, uv_layers, color_layers):
    # Sample the kept side of this UV island across the narrow new strip. The
    # existing base boundary uses its exact UVs even when it crosses an atlas seam.
    a, b = base_edge.verts
    ab = b.co - a.co
    source = {loop.vert: loop for loop in base_face.loops}
    for layer in uv_layers:
        start, end = source[a][layer].uv, source[b][layer].uv
        inner = sum((loop[layer].uv for loop in base_face.loops), Vector((0., 0.))) / len(base_face.loops)
        for loop in face.loops:
            t = min(1., max(0., (loop.vert.co-a.co).dot(ab)/ab.length_squared))
            uv = start.lerp(end, t)
            if loop.vert not in (a, b):
                uv = uv.lerp(inner, .035)
            loop[layer].uv = uv
    for layer in color_layers:
        start, end = np.array(source[a][layer]), np.array(source[b][layer])
        for loop in face.loops:
            t = min(1., max(0., (loop.vert.co-a.co).dot(ab)/ab.length_squared))
            loop[layer] = tuple((1-t)*start + t*end)


def check_intersections(bm, strip):
    origin = bm.faces.layers.int.get(DONOR_FACE)
    require(origin is not None, "Donor face provenance lost on join")
    band = set(strip)
    base = [f for f in bm.faces if f not in band and not f[origin]]
    donor = [f for f in bm.faces if f not in band and f[origin]]
    bm.verts.index_update()
    vertices = [v.co for v in bm.verts]

    def tree(faces):
        polygons = [[v.index for v in f.verts] for f in faces]
        return BVHTree.FromPolygons(vertices, polygons)

    base_tree, donor_tree, band_tree = tree(base), tree(donor), tree(strip)
    require(not base_tree.overlap(donor_tree), "Fitted donor intersects retained base geometry")
    for faces, other_tree in ((base, base_tree), (donor, donor_tree), (strip, band_tree)):
        for i, j in band_tree.overlap(other_tree):
            if not set(faces[j].verts).intersection(strip[i].verts):
                raise ValueError("Stitch strip intersects itself or the neighboring surface")
    bm.faces.layers.int.remove(origin)


def stitch(bm, axis, radius, eps):
    tag = bm.verts.layers.int.get(TAG)
    require(tag is not None, "Collar marks lost on join")
    base = directed_ring(bm, tag, 1, True)
    patch = directed_ring(bm, tag, 2, False)
    start = min(range(len(patch)), key=lambda i: (patch[i].co-base[0].co).length_squared)
    patch = patch[start:] + patch[:start]
    bpos, ppos = perimeter(base), perimeter(patch)
    # Reject contours whose seam correspondence would fold or span the body.
    def sample(ring, pos, t):
        i = min(len(ring)-1, int(np.searchsorted(pos, t, side="right"))-1)
        return ring[i].co.lerp(ring[(i+1)%len(ring)].co, (t-pos[i])/(pos[i+1]-pos[i]))
    for t in np.linspace(0,1,max(len(base),len(patch)),endpoint=False):
        delta = sample(base,bpos,t) - sample(patch,ppos,t)
        require((delta-axis*delta.dot(axis)).length <= .55*radius,
                "Fitted collar contours differ too much; check landmarks, radius, and donor geometry")
    uv_layers = list(bm.loops.layers.uv.values())
    color_layers = list(bm.loops.layers.float_color.values()) + list(bm.loops.layers.color.values())
    i = j = 0
    strip = []
    source_edges = [bm.edges.get((v,base[(k+1)%len(base)])) for k,v in enumerate(base)]
    surface = [edge.link_faces[0] for edge in source_edges]
    while i < len(base) or j < len(patch):
        edge_id = i % len(base)
        a, b = base[edge_id], patch[j%len(patch)]
        if j == len(patch) or (i < len(base) and bpos[i+1] <= ppos[j+1]):
            i += 1
            vertices = (a,base[i%len(base)],b)
        else:
            j += 1
            vertices = (a,patch[j%len(patch)],b)
        face = bm.faces.new(vertices)
        require(face.calc_area() > eps*eps, "Degenerate bridge triangle")
        original = surface[edge_id]
        face.material_index = original.material_index
        face.smooth = original.smooth
        band_attributes(face, source_edges[edge_id], original, uv_layers, color_layers)
        strip.append(face)
    require(all(e.is_contiguous and len(e.link_faces)==2 for f in strip for e in f.edges),
            "Bridge is open or its winding is inconsistent")
    check_intersections(bm, strip)
    bm.verts.layers.int.remove(tag)
    return len(strip)


def base_cut(base, placement, preview=False):
    config = json.loads(placement.read_text())
    collar = config["collar"]
    center, axis = vector(collar["center"], "center"), vector(collar["normal"], "normal")
    require(axis.length > 1e-9, "Collar normal is zero")
    axis.normalize()
    radius, band = positive(collar["radius"], "radius"), positive(collar["band"], "band")
    require(band <= radius, "Band must be no wider than the collar radius")
    eps = max(1e-8, radius * 1e-6)
    require(band > 10*eps, "Band too thin at this scale")
    fit, error = (None, None) if preview else similarity(
        config["landmarks"], positive(config.get("max_landmark_error",radius*.25), "max_landmark_error"))
    bone = config.get("base_bone")
    require(bone is None or isinstance(bone,str) and bone, "base_bone must be an existing joint name")
    check_source(base, allow_rig=bool(bone))
    if bone:
        import part_skin
        doc, raw = part_skin.unpack(base)
        part_skin.binding(doc, raw, config.get("base_object"), bone)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    target, _ = load_mesh(base, config.get("base_object"))
    if bone:
        rig = target.find_armature()
        require(rig is not None and bone in rig.data.bones, "Select a mesh bound to base_bone")
        rig.data.pose_position = "REST"
        bpy.context.view_layer.update()
    target_world = target.matrix_world.copy()
    removed = prepare(target, target_world, center, axis, radius, eps, False, preview=preview)
    return config, center, axis, radius, band, eps, fit, error, target, removed


def preflight(base, placement):
    prepared = base_cut(base, placement)
    return {"preflight":"ok","removed_base_faces_after_cut":prepared[-1],
            "max_landmark_residual":prepared[7]}


def preview_region(base, placement, output):
    require(not output.exists() and output.suffix.lower() == ".glb", "Choose an unused .glb preview path")
    *_, target, selected = base_cut(base, placement, preview=True)
    # The cut mesh is already in bind-pose world coordinates. Export a static
    # copy without the source object's parent, local transform or armature.
    preview = bpy.data.objects.new("Patch region", target.data)
    bpy.context.collection.objects.link(preview)
    bpy.ops.object.select_all(action="DESELECT")
    preview.select_set(True)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".forge-region-", dir=output.parent) as work:
        staged = Path(work) / "region.glb"
        status = bpy.ops.export_scene.gltf(filepath=str(staged), export_format="GLB",
                                           use_selection=True, export_animations=False)
        require("FINISHED" in status and staged.is_file(), "Region preview export failed")
        os.link(staged, output)
    return {"output": str(output), "selected_faces_after_cut": selected,
            "total_faces_after_cut": len(preview.data.polygons)}


def run(base, patch, placement, output):
    require(not output.exists(), f"Output already exists: {output}")
    require(output.suffix.lower() == ".glb", "Output must have a .glb suffix")
    check_source(patch)
    config, center, axis, radius, band, eps, fit, error, target, removed = base_cut(base, placement)
    target_world = target.matrix_world.copy()
    extra, imported = load_mesh(patch, config.get("patch_object"))
    prepare(extra, fit @ extra.matrix_world, center+axis*band, axis, radius, eps, True)
    # Geometry is in common world coordinates. Join under one local transform so
    # Blender merges independent material slots, UVs and vertex attributes.
    bone = config.get("base_bone")
    if bone:
        group = extra.vertex_groups.new(name=bone)
        group.add(list(range(len(extra.data.vertices))), 1., "REPLACE")
    extra.parent = None
    extra.matrix_world = target_world.copy()
    for obj in imported - {extra}:
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    target.select_set(True)
    extra.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.join()
    bm = bmesh.new()
    try:
        bm.from_mesh(target.data)
        added = stitch(bm, axis, radius, eps)
        bm.transform(target_world.inverted())
        bm.normal_update()
        bm.to_mesh(target.data)
    finally:
        bm.free()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".forge-stitch-", dir=output.parent) as work:
        staged = Path(work)/"result.glb"
        if bone:
            target.find_armature().select_set(True)
        status = bpy.ops.export_scene.gltf(filepath=str(staged), export_format="GLB", use_selection=bool(bone),
                                           export_animations=False, export_all_influences=True, export_yup=True)
        require("FINISHED" in status and staged.is_file(), "GLB export failed")
        if bone:
            import part_skin
            merged = Path(work)/"original-rig.glb"
            part_skin.transplant(base,staged,merged,config.get("base_object"),bone)
            staged = merged
        check_source(staged, allow_rig=bool(bone))
        os.link(staged, output)  # Atomic no-clobber, including concurrent runs.
    return {"output":str(output),"removed_base_faces_after_cut":removed,"bridge_triangles":added,
            "max_landmark_residual":error}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    parser.add_argument("--preflight", action="store_true")
    parser.add_argument("--preview-region", action="store_true")
    for flag in ("base","patch","placement","output"):
        parser.add_argument("--"+flag, type=Path, required=flag in ("base","placement"))
    try:
        args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
        if args.preview_region:
            if not args.output:
                parser.error("--output is required for the region preview")
            result = preview_region(args.base, args.placement, args.output)
        elif args.preflight:
            result = preflight(args.base,args.placement)
        else:
            if not args.patch or not args.output:
                parser.error("--patch and --output are required for stitching")
            result = run(args.base,args.patch,args.placement,args.output)
        print(json.dumps(result))
    except (ValueError, KeyError, OSError, RuntimeError) as exc:
        print("Part stitching failed:",exc,file=sys.stderr)
        sys.exit(1)
