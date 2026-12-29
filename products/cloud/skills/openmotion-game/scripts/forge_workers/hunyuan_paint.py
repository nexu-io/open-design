"""Generate a textured static GLB locally with Tencent Hunyuan3D-Paint v2.0 and Hunyuan3D-Swift's MLX port."""

import argparse
import json
import os
import sys
import tempfile
import time
from pathlib import Path


VIEW_NAMES = ("front", "back", "left", "right")
AZIMUTHS = (0, 90, 180, 270, 0, 180)
ELEVATIONS = (0, 0, 0, 0, 90, -90)
# Discrete camera IDs for these six directions in Tencent's Paint v2.0 pipeline.
CAMERA_IDS = (21, 12, 15, 18, 43, 37)
LATENT_SCALE = 0.18215
VIEW_SIZE = 512


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mesh", type=Path, help="Static source mesh in glTF coordinates")
    parser.add_argument("output", type=Path, help="Output GLB with an embedded RGB texture")
    for name in VIEW_NAMES:
        parser.add_argument("--" + name, type=Path, required=name == "front", help=f"{name.title()} reference artwork")
    parser.add_argument("--runtime", type=Path, default=os.environ.get("HUNYUAN_PAINT_ROOT"),
                        help="Hunyuan3D-Swift/python/paint source directory (HUNYUAN_PAINT_ROOT)")
    parser.add_argument("--weights", type=Path, default=os.environ.get("HUNYUAN_PAINT_WEIGHTS"),
                        help="Local hunyuan3d-paint-v2-0 folder containing vae/ and unet/")
    parser.add_argument("--tris", type=int, default=40000, help="Maximum triangle count before UV unwrapping")
    parser.add_argument("--tex", type=int, default=1024, help="UV texture side length in pixels")
    parser.add_argument("--steps", type=int, default=24, help="UniPC diffusion steps")
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()
    if not args.runtime or not (args.runtime / "hy3dpaint_mlx").is_dir():
        parser.error("Supply --runtime or HUNYUAN_PAINT_ROOT pointing to Hunyuan3D-Swift/python/paint")
    args.weights = args.weights or args.runtime / "weights/hunyuan3d-paint-v2-0"
    if args.output.suffix.lower() != ".glb" or args.output.resolve() == args.mesh.resolve():
        parser.error("Choose a .glb output path distinct from the source mesh")
    if args.tris < 4 or args.tex < 16 or not 1 <= args.steps <= 1000:
        parser.error("Use --tris >= 4, --tex >= 16 and 1–1000 steps")
    required = [args.mesh, *(getattr(args, name) for name in VIEW_NAMES if getattr(args, name))]
    for component in ("vae", "unet"):
        required.extend(args.weights / component / filename for filename in ("config.json", "diffusion_pytorch_model.safetensors"))
    for path in required:
        if not path.is_file():
            parser.error(f"Missing local input: {path}")
    return args


def unwrap_mesh(args):
    import numpy as np
    import trimesh
    import xatlas

    mesh = trimesh.load_mesh(args.mesh)
    input_faces = len(mesh.faces)
    if input_faces == 0 or not np.isfinite(mesh.vertices).all():
        raise ValueError("Source mesh must contain finite vertices and triangles")
    if input_faces > args.tris:
        mesh = mesh.simplify_quadric_decimation(face_count=args.tris)
    atlas = xatlas.Atlas()
    atlas.add_mesh(np.ascontiguousarray(mesh.vertices, dtype=np.float32), np.ascontiguousarray(mesh.faces, dtype=np.uint32))
    pack = xatlas.PackOptions()
    pack.resolution = args.tex
    pack.padding = 3
    atlas.generate(pack_options=pack)
    remap, faces, uv = atlas[0]
    return mesh.vertices[remap].astype(np.float32), faces.astype(np.int64), uv, input_faces


def reference_pixels(path):
    import numpy as np
    from PIL import Image

    with Image.open(path) as source:
        image = source.convert("RGBA")
    bounds = image.getchannel("A").getbbox()
    if not bounds:
        raise ValueError(f"Fully transparent reference: {path}")
    image = image.crop(bounds)
    side = max(1, int(max(image.size) * 1.44))
    framed = Image.new("RGB", (side, side), "white")
    framed.paste(image, ((side - image.width) // 2, (side - image.height) // 2), image)
    return np.asarray(framed.resize((VIEW_SIZE, VIEW_SIZE), Image.Resampling.LANCZOS), np.float32) / 255


def load_weights(model, folder, rename):
    import mlx.core as mx
    from mlx.utils import tree_flatten
    from hy3dpaint_mlx.convert import load_torch_weights

    weights = mx.load(str(folder / "diffusion_pytorch_model.safetensors"))
    expected = dict(tree_flatten(model.parameters()))
    for key, tensor in weights.items():
        target = expected.pop(key.replace(*rename), None)
        shape = tensor.shape
        if tensor.ndim == 4:
            shape = (shape[0], shape[2], shape[3], shape[1])
        if target is None or target.shape != shape:
            raise ValueError(f"Incompatible {folder.name} weight: {key}")
    if expected:
        raise ValueError(f"Missing {folder.name} parameters: {', '.join(list(expected)[:5])}")
    load_torch_weights(model, weights, renames=[rename])


def generate_views(normals, positions, references, args):
    import mlx.core as mx
    import numpy as np
    from hy3dpaint_mlx.scheduler import UniPCScheduler
    from hy3dpaint_mlx.unet2p5d import UNet2p5DConditionModel
    from hy3dpaint_mlx.vae import AutoencoderKL

    vae_dir, unet_dir = args.weights / "vae", args.weights / "unet"
    vae = AutoencoderKL.from_config(json.loads((vae_dir / "config.json").read_text()))
    unet = UNet2p5DConditionModel(json.loads((unet_dir / "config.json").read_text()))
    load_weights(vae, vae_dir, (".to_out.0.", ".to_out."))
    load_weights(unet, unet_dir, ("transformer_blocks.0.transformer.", "transformer_blocks.0."))

    def encode(images):
        encoded = []
        for image in images:
            pixels = mx.array(image[None] * 2 - 1).astype(mx.float16)
            latent = vae.encode_mean(pixels) * LATENT_SCALE
            mx.eval(latent)
            encoded.append(latent[0])
        return mx.stack(encoded)[None].astype(mx.float16)

    normal_latents = encode(normals)
    position_latents = encode(positions)
    reference_latents = encode(references)
    conditioned = unet.compute_condition_embed(reference_latents)
    cameras = mx.array([CAMERA_IDS])
    text = unet.unet.learned_text_clip_gen
    blank = mx.zeros_like(reference_latents)
    scheduler = UniPCScheduler()
    scheduler.set_timesteps(args.steps)
    mx.random.seed(args.seed)
    shape = (1, len(CAMERA_IDS), VIEW_SIZE // 8, VIEW_SIZE // 8, 4)
    latent = mx.random.normal(shape).astype(mx.float16) * scheduler.init_noise_sigma()
    for index, timestep in enumerate(scheduler.timesteps, 1):
        t = int(timestep)
        positive = unet(latent, t, text, normal_latents, position_latents, reference_latents, cameras,
                        condition_embed_dict=conditioned)
        mx.eval(positive)
        negative = unet(latent, t, mx.zeros_like(text), normal_latents, position_latents, blank, cameras, ref_scale=0)
        mx.eval(negative)
        latent = scheduler.step(negative + 2 * (positive - negative), t, latent).astype(mx.float16)
        if not mx.all(mx.isfinite(latent)).item():
            raise ValueError(f"Nonfinite Paint latent at step {index}")
        mx.clear_cache()
        print(f"Paint step {index}/{args.steps}", flush=True)
    result = []
    for view in latent[0]:
        pixels = np.asarray(vae.decode(view[None] / LATENT_SCALE)[0], np.float32)
        if not np.isfinite(pixels).all():
            raise ValueError("Invalid pixels from Paint VAE")
        result.append(np.clip((pixels + 1) / 2, 0, 1))
    return result


def main():
    args = arguments()
    sys.path.insert(0, str(args.runtime.resolve()))
    import mlx.core as mx
    import numpy as np
    import trimesh
    from PIL import Image
    from hy3dpaint_mlx.mesh_render import MeshRender

    start = time.monotonic()
    names = [name for name in VIEW_NAMES if getattr(args, name)]
    references = [reference_pixels(getattr(args, name)) for name in names]
    vertices, faces, uv, input_faces = unwrap_mesh(args)
    renderer = MeshRender()
    renderer.load_mesh(vertices, faces)
    renderer.set_uv(uv, faces)
    normals, positions = zip(*(renderer.render_control(e, a, VIEW_SIZE) for e, a in zip(ELEVATIONS, AZIMUTHS)))
    generated = generate_views(normals, positions, references, args)
    views = []
    for pixels in generated:
        view = Image.fromarray((pixels * 255).astype(np.uint8)).resize((1024, 1024), Image.Resampling.LANCZOS)
        views.append(np.asarray(view, np.float32) / 255)
    texture, covered = renderer.bake(views, ELEVATIONS, AZIMUTHS, texture_size=args.tex,
                                     weights=[1, 0.1, 0.5, 0.1, 0.05, 0.05])
    if not covered.any():
        raise ValueError("No painted texels on the mesh")
    texture = renderer.inpaint(texture, covered)
    albedo = Image.fromarray((np.clip(texture, 0, 1) * 255).astype(np.uint8))
    material = trimesh.visual.material.PBRMaterial(baseColorTexture=albedo, baseColorFactor=[255, 255, 255, 255],
                                                  metallicFactor=0, roughnessFactor=1)
    visual = trimesh.visual.TextureVisuals(uv=uv, material=material)
    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False, visual=visual)
    payload = mesh.export(file_type="glb")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=args.output.parent, delete=False) as tmp:
        path = Path(tmp.name)
        try:
            tmp.write(payload)
            tmp.flush()
            path.replace(args.output)
        finally:
            path.unlink(missing_ok=True)
    print(json.dumps({"output": str(args.output), "reference_views": names, "generated_views": len(views),
                      "texture_size": args.tex, "input_faces": input_faces, "output_faces": len(faces),
                      "steps": args.steps, "seed": args.seed, "seconds": round(time.monotonic() - start, 2),
                      "peak_mlx_gb": round(mx.get_peak_memory() / 1e9, 2)}))


if __name__ == "__main__":
    main()
