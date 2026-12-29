"""Project calibrated views into the visible texels of an existing color atlas."""
import argparse
import os
import sys
import tempfile
from pathlib import Path
from typing import NamedTuple

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay_glb import read_overlay_source, write_overlay
from projection_frame import load_projection_mesh

argv = sys.argv[sys.argv.index('--') + 1:]
parser = argparse.ArgumentParser()
parser.add_argument('in_glb')
parser.add_argument('out_glb')
parser.add_argument('--back', default='', help='Calibrated 180-deg back view PNG (white bg)')
parser.add_argument('--front', default='', help='Optional calibrated 0-deg front view PNG (white bg)')
parser.add_argument('--right', default='', help='Optional calibrated +90-deg right view PNG (white bg)')
parser.add_argument('--left', default='', help='Optional calibrated -90-deg left view PNG (white bg)')
parser.add_argument('--ortho-scale', type=float, default=1.25)
parser.add_argument('--center-z', type=float, default=0.50)
parser.add_argument('--white-thresh', type=float, default=0.96, help='RGB threshold above which pixel is treated as background')
parser.add_argument('--feather-min', type=float, default=0.08, help='Minimum normal alignment dot product to begin blending')
parser.add_argument('--feather-full', type=float, default=0.45, help='Normal alignment dot product for full view weight')
parser.add_argument('--yaw', type=float, default=0)
args = parser.parse_args(argv)
if Path(args.out_glb).suffix.lower() != '.glb' or os.path.lexists(args.out_glb):
    parser.error(f'Choose an unused .glb output filename: {args.out_glb}')
if args.ortho_scale <= 0:
    parser.error('--ortho-scale must be positive')

view_paths = {
    'back': args.back,
    'front': args.front,
    'right': args.right,
    'left': args.left,
}
active_views = {k: Path(v) for k, v in view_paths.items() if v}
if not active_views:
    raise RuntimeError('Specify at least one view PNG via --back, --left, --right, or --front.')

overlay = read_overlay_source(args.in_glb)
mesh_obj = load_projection_mesh(args.in_glb, args.yaw, True)
uv_coords = np.empty(len(mesh_obj.data.loops) * 2, dtype=np.float32)
mesh_obj.data.uv_layers[0].uv.foreach_get('vector', uv_coords)
if not np.isfinite(uv_coords).all() or uv_coords.min() < -1e-5 or uv_coords.max() > 1 + 1e-5:
    raise ValueError('Overlay requires a single UV atlas within [0, 1]; tiled UVs are unsupported')
# Resolve the original glTF base-color slot even if Blender inserted mixing nodes.
with tempfile.TemporaryDirectory() as work:
    atlas = Path(work) / ('source.png' if overlay.image.startswith(b'\x89PNG') else 'source.jpg')
    atlas.write_bytes(overlay.image)
    base_img = bpy.data.images.load(str(atlas))
    base_img.pack()
tw, th = base_img.size[0], base_img.size[1]
base_px = np.array(base_img.pixels[:], dtype=np.float32).reshape((th, tw, 4))

# View camera basis vectors in Blender Z-up space (matching render_ortho_guides.py):
#   cam_dir = unit vector FROM surface TOWARD camera
#   right_v = unit vector pointing toward +U (image right)
VIEW_BASIS = {
    'back':  (Vector((0.0, -1.0, 0.0)), Vector((1.0, 0.0, 0.0))),
    'front': (Vector((0.0,  1.0, 0.0)), Vector((-1.0, 0.0, 0.0))),
    'right': (Vector((1.0,  0.0, 0.0)), Vector((0.0, 1.0, 0.0))),
    'left':  (Vector((-1.0, 0.0, 0.0)), Vector((0.0, -1.0, 0.0))),
}


class ReferenceView(NamedTuple):
    name: str
    width: int
    height: int
    rgb: np.ndarray
    confidence: np.ndarray
    camera_direction: Vector
    right: Vector
    camera_depth: float


def silhouette_confidence(foreground):
    """Fade the reference into the native atlas near uncertain cutout edges."""
    radius = max(1, min(8, round(min(foreground.shape) / 512)))
    confidence = foreground.astype(np.float32)
    interior = foreground
    for step in range(radius):
        padded = np.pad(interior, 1)
        inset = (interior & padded[:-2, 1:-1] & padded[2:, 1:-1]
                 & padded[1:-1, :-2] & padded[1:-1, 2:])
        confidence[interior & ~inset] = (step + 0.5) / radius
        interior = inset
    return confidence


loaded_views = []
for vname, vpath in active_views.items():
    img = bpy.data.images.load(str(vpath))
    vw, vh = img.size[0], img.size[1]
    vpx = np.array(img.pixels[:], dtype=np.float32).reshape((vh, vw, 4))
    fg = (
        (vpx[:, :, 0] < args.white_thresh)
        | (vpx[:, :, 1] < args.white_thresh)
        | (vpx[:, :, 2] < args.white_thresh)
    )
    if vw != vh:
        raise ValueError(f'{vname} needs a square view matching the orthographic guide')
    if np.any(vpx[:, :, 3] < 0.5):
        fg = vpx[:, :, 3] > 0.5
    cam_dir, right_v = VIEW_BASIS[vname]
    # Cast from outside the mesh. A ray started ahead of the surface can skip thin armor.
    camera_depth = max(vertex.co.dot(cam_dir) for vertex in mesh_obj.data.vertices) + 0.1
    loaded_views.append(ReferenceView(vname, vw, vh, vpx[:, :, :3], silhouette_confidence(fg),
                                      cam_dir, right_v, camera_depth))


def sample_bilinear(rgb_arr, confidence, u_px, v_px):
    h, w = confidence.shape
    if u_px < 0.0 or u_px > (w - 1) or v_px < 0.0 or v_px > (h - 1):
        return None
    x0 = int(u_px)
    y0 = int(v_px)
    x1 = min(w - 1, x0 + 1)
    y1 = min(h - 1, y0 + 1)
    fx = u_px - x0
    fy = v_px - y0
    w00 = (1.0 - fx) * (1.0 - fy) * float(confidence[y0, x0])
    w10 = fx * (1.0 - fy) * float(confidence[y0, x1])
    w01 = (1.0 - fx) * fy * float(confidence[y1, x0])
    w11 = fx * fy * float(confidence[y1, x1])
    wsum = w00 + w10 + w01 + w11
    if wsum <= 1e-6:
        return None
    col = (
        rgb_arr[y0, x0] * w00
        + rgb_arr[y0, x1] * w10
        + rgb_arr[y1, x0] * w01
        + rgb_arr[y1, x1] * w11
    ) / wsum
    return col, wsum


bm = bmesh.new()
bm.from_mesh(mesh_obj.data)
bmesh.ops.triangulate(bm, faces=bm.faces[:])
bm.faces.ensure_lookup_table()
bm.faces.index_update()
bvh = BVHTree.FromBMesh(bm)

uv_layer = bm.loops.layers.uv[0]
half_s = args.ortho_scale * 0.5
cz = args.center_z
feather_span = max(1e-3, args.feather_full - args.feather_min)

fused_rgb = base_px[:, :, :3].copy()
view_hits = {vname: 0 for vname in active_views}

for f in bm.faces:
    fn = f.normal
    # Skip triangles that face away from ALL provided views
    if not any(fn.dot(view.camera_direction) > -0.15 for view in loaded_views):
        continue

    loops = f.loops
    u0, v0 = loops[0][uv_layer].uv.x * tw, loops[0][uv_layer].uv.y * th
    u1, v1 = loops[1][uv_layer].uv.x * tw, loops[1][uv_layer].uv.y * th
    u2, v2 = loops[2][uv_layer].uv.x * tw, loops[2][uv_layer].uv.y * th

    min_u = max(0, int(min(u0, u1, u2)) - 1)
    max_u = min(tw - 1, int(max(u0, u1, u2)) + 1)
    min_v = max(0, int(min(v0, v1, v2)) - 1)
    max_v = min(th - 1, int(max(v0, v1, v2)) + 1)
    denom = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2)
    if abs(denom) < 1e-6:
        continue

    p0, p1, p2 = loops[0].vert.co, loops[1].vert.co, loops[2].vert.co
    n0, n1, n2 = loops[0].vert.normal, loops[1].vert.normal, loops[2].vert.normal

    for py in range(min_v, max_v + 1):
        fy = py + 0.5
        for px_i in range(min_u, max_u + 1):
            fx = px_i + 0.5
            w0 = ((v1 - v2) * (fx - u2) + (u2 - u1) * (fy - v2)) / denom
            w1 = ((v2 - v0) * (fx - u2) + (u0 - u2) * (fy - v2)) / denom
            w2 = 1.0 - w0 - w1
            if w0 < -0.02 or w1 < -0.02 or w2 < -0.02:
                continue

            pos = p0 * w0 + p1 * w1 + p2 * w2
            nrm = (n0 * w0 + n1 * w1 + n2 * w2).normalized()

            acc_col = np.zeros(3, dtype=np.float32)
            acc_w = 0.0
            max_blend = 0.0

            for (vname, vw, vh, vrgb, confidence, cam_dir, right_v, camera_depth) in loaded_views:
                ndot = nrm.dot(cam_dir)
                if ndot <= args.feather_min:
                    continue
                origin = pos + cam_dir * (camera_depth - pos.dot(cam_dir))
                hit_loc, _, hit_face, _ = bvh.ray_cast(origin, -cam_dir)
                if hit_loc is None or (hit_face != f.index and abs((hit_loc - pos).dot(cam_dir)) > 1e-6):
                    continue

                u_proj = pos.dot(right_v)
                bu_f = ((u_proj / half_s) * 0.5 + 0.5) * (vw - 1)
                bv_f = (((pos.z - cz) / half_s) * 0.5 + 0.5) * (vh - 1)
                sample = sample_bilinear(vrgb, confidence, bu_f, bv_f)
                if sample is None:
                    continue
                col, trust = sample
                t = min(1.0, max(0.0, (ndot - args.feather_min) / feather_span))
                blend = t * t * (3.0 - 2.0 * t) * trust
                # Sharp incidence priority (power 3) so the most direct camera dominates overlap zones
                vw_weight = (ndot ** 3) * blend
                acc_col += col * vw_weight
                acc_w += vw_weight
                if blend > max_blend:
                    max_blend = blend
                view_hits[vname] += 1

            if acc_w > 1e-6:
                proj_col = acc_col / acc_w
                fused_rgb[py, px_i] = base_px[py, px_i, :3] * (1.0 - max_blend) + proj_col * max_blend

bm.free()
base_px[:, :, :3] = np.clip(fused_rgb, 0.0, 1.0)
base_img.pixels[:] = base_px.ravel().tolist()
if not all(view_hits.values()):
    raise ValueError(f'No usable projected texels for one or more views: {view_hits}')
with tempfile.TemporaryDirectory() as work:
    atlas = Path(work) / 'base-color.png'
    base_img.filepath_raw = str(atlas)
    base_img.file_format = 'PNG'
    base_img.save()
    write_overlay(args.out_glb, overlay, atlas.read_bytes())
print(f'OVERLAY {args.out_glb} ({view_hits})', flush=True)
