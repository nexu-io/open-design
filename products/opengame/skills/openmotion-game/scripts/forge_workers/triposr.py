"""Run local VAST TripoSR and encode its predicted colors into a single UV atlas."""

import argparse
import math
from pathlib import Path
import sys
import types

import numpy as np
from PIL import Image, ImageOps
from scipy import ndimage
from skimage.measure import marching_cubes
import torch
import trimesh


def prepare(path):
    with Image.open(path) as source:
        rgba = ImageOps.exif_transpose(source).convert("RGBA")
    rgba.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
    if rgba.getchannel("A").getextrema()[0] == 255:
        rgb = np.asarray(rgba, dtype=np.int16)[:, :, :3]
        border = np.concatenate((rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]))
        background = np.median(border, axis=0)
        if np.quantile(np.abs(border - background).max(axis=1), .95) > 16:
            raise ValueError("Use a transparent cutout or provide solid background margins.")
        similar = np.abs(rgb - background).max(axis=2) <= 12
        seeds = np.zeros_like(similar)
        seeds[[0, -1], :] = similar[[0, -1], :]
        seeds[:, [0, -1]] = similar[:, [0, -1]]
        foreground = ~ndimage.binary_propagation(seeds, mask=similar)
        rgba.putalpha(Image.fromarray(foreground.astype(np.uint8) * 255))
    bounds = rgba.getchannel("A").getbbox()
    if not bounds:
        raise ValueError("The input contains no foreground.")
    subject = rgba.crop(bounds)
    side = max(96, round(max(subject.size) / .85))
    image = Image.new("RGB", (side, side), (127, 127, 127))
    image.paste(subject, ((side - subject.width) // 2, (side - subject.height) // 2), subject)
    return image


def surface_extractor(triangles):
    # TripoSR's MarchingCubeHelper imports this two-argument interface even on CPU.
    # Adapt skimage's axis convention and control mesh density on the sampled field.
    def surface(field, level):
        grid = field.detach().cpu().numpy()
        step = 1
        while step < min(grid.shape):
            vertices, faces, _, _ = marching_cubes(grid, level, step_size=step, allow_degenerate=False)
            if triangles is None or len(faces) <= triangles:
                return torch.from_numpy(vertices[:, ::-1].copy()), torch.from_numpy(faces.astype(np.int64))
            step = max(step + 1, math.ceil(step * math.sqrt(len(faces) / triangles)))
        raise ValueError("No surface satisfies the requested triangle budget.")
    return surface


def textured_mesh(mesh, size):
    # Pack each triangle's three inferred colors into a separate padded UV tile.
    # Splitting UV seams preserves the original positions and smooth normals.
    faces = mesh.faces
    columns = math.ceil(math.sqrt(len(faces)))
    tile = size // columns
    if tile < 4:
        raise ValueError("The atlas is too small for the extracted triangles.")
    colors = np.asarray(mesh.visual.vertex_colors[:, :3], dtype=np.float32) / 255
    linear = np.where(colors <= .04045, colors / 12.92, ((colors + .055) / 1.055) ** 2.4)[faces]
    pixels = np.zeros((size, size, 3), np.uint8)
    x = np.arange(columns * tile)[None, :]
    u = np.clip((x % tile - 1) / (tile - 3), 0, 1)
    for row in range(0, columns * tile, 32):
        y = np.arange(row, min(columns * tile, row + 32))[:, None]
        v = np.clip((y % tile - 1) / (tile - 3), 0, 1)
        total = np.maximum(1, u + v)
        b, c = (u / total)[..., None], (v / total)[..., None]
        face = np.minimum((y // tile) * columns + x // tile, len(faces) - 1)
        samples = linear[face]
        rgb = samples[:, :, 0] * (1 - b - c) + samples[:, :, 1] * b + samples[:, :, 2] * c
        srgb = np.where(rgb <= .0031308, rgb * 12.92, 1.055 * np.maximum(rgb, 0) ** (1 / 2.4) - .055)
        pixels[row:row + len(y), :columns * tile] = np.rint(255 * np.clip(srgb, 0, 1))
    ids = np.arange(len(faces))
    origins = np.column_stack((ids % columns, ids // columns)) * tile
    corners = np.array([[1.5, 1.5], [tile - 1.5, 1.5], [1.5, tile - 1.5]])
    uv = ((origins[:, None] + corners) / size).reshape(-1, 2)
    uv[:, 1] = 1 - uv[:, 1]
    material = trimesh.visual.material.PBRMaterial(baseColorTexture=Image.fromarray(pixels),
                                                   metallicFactor=0, roughnessFactor=1)
    return trimesh.Trimesh(vertices=mesh.vertices[faces].reshape(-1, 3),
                           faces=np.arange(faces.size).reshape(-1, 3),
                           vertex_normals=mesh.vertex_normals[faces].reshape(-1, 3),
                           visual=trimesh.visual.TextureVisuals(uv=uv, material=material), process=False)


def load_system(source, triangles=None):
    sys.path.insert(0, str(Path(source).resolve()))
    bridge = types.ModuleType("torchmcubes")
    bridge.marching_cubes = surface_extractor(triangles)
    sys.modules["torchmcubes"] = bridge
    from tsr.system import TSR
    from tsr.utils import to_gradio_3d_orientation
    return TSR, to_gradio_3d_orientation


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("front", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--resolution", type=int, required=True)
    parser.add_argument("--tex", type=int, required=True)
    parser.add_argument("--tris", type=int, required=True)
    args = parser.parse_args()
    if not (args.weights / "model.ckpt").is_file() or not (args.source / "tsr/system.py").is_file():
        parser.error("Supply installed TripoSR source and checkpoint paths.")
    if args.tex < 16 or args.tris < 4 or args.resolution < 8:
        parser.error("Invalid mesh or texture budget.")
    TSR, to_gradio_3d_orientation = load_system(args.source, min(args.tris, (args.tex // 4) ** 2))
    device = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
    model = TSR.from_pretrained(str(args.weights.resolve()), "config.yaml", "model.ckpt").eval().to(device)
    model.renderer.set_chunk_size(8192)
    with torch.inference_mode():
        codes = model([prepare(args.front)], device)
        mesh = model.extract_mesh(codes, True, resolution=args.resolution)[0]
    mesh = to_gradio_3d_orientation(mesh)
    if mesh.volume < 0:
        mesh.invert()
    textured_mesh(mesh, args.tex).export(args.output, file_type="glb")


if __name__ == "__main__":
    main()
