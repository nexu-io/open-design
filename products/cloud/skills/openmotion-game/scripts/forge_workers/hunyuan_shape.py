"""Generate a bare Hunyuan3D-2mv mesh from local checkpoints and labeled views."""
import argparse
import gc
import os
from pathlib import Path
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--front', type=Path, required=True)
    for view in ('left', 'back', 'right'):
        parser.add_argument('--' + view, type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--weights', type=Path, required=True)
    parser.add_argument('--config', type=Path, required=True)
    parser.add_argument('--adaptive-source', type=Path)
    parser.add_argument('--steps', type=int, default=30)
    parser.add_argument('--resolution', type=int, default=256)
    parser.add_argument('--seed', type=int, default=12345)
    args = parser.parse_args()
    for key in ('HF_HUB_OFFLINE', 'TRANSFORMERS_OFFLINE', 'PYTORCH_ENABLE_MPS_FALLBACK'):
        os.environ.setdefault(key, '1')
    sys.path.insert(0, str(args.source.resolve()))
    import torch
    from PIL import Image
    from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline
    from hy3dgen.shapegen.pipelines import export_to_trimesh

    views = {}
    for name in ('front', 'left', 'back', 'right'):
        path = getattr(args, name)
        if path:
            with Image.open(path) as image:
                rgba = image.convert('RGBA')
            if not rgba.getchannel('A').getbbox():
                parser.error(f'{name} view is fully transparent')
            views[name] = rgba
    device = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
    precision = torch.float32 if device == 'cpu' else torch.float16
    pipeline = Hunyuan3DDiTFlowMatchingPipeline.from_single_file(
        str(args.weights), str(args.config), device=device, dtype=precision, use_safetensors=True)
    if args.adaptive_source:
        sys.path.insert(0, str(args.adaptive_source.resolve() / 'src'))
        from abstract3d.backends.hunyuan3d_runtime import _AdaptiveVolumeDecoder
        pipeline.vae.volume_decoder = _AdaptiveVolumeDecoder(coarse_resolution=64)
    with torch.inference_mode():
        latent = pipeline(image=views, num_inference_steps=args.steps, guidance_scale=5.0,
                          generator=torch.Generator('cpu').manual_seed(args.seed), output_type='latent')
        del pipeline.model, pipeline.conditioner
        gc.collect()
        if device == 'mps':
            torch.mps.empty_cache()
        field = pipeline.vae(latent / pipeline.vae.scale_factor)
        surfaces = pipeline.vae.latents2mesh(field, bounds=1.01, mc_level=0, num_chunks=2048,
                                             octree_resolution=args.resolution, enable_pbar=False)
        mesh = export_to_trimesh(surfaces)[0]
    if mesh is None or not len(mesh.faces):
        raise ValueError('No mesh surface was extracted')
    mesh.export(args.output, file_type='glb')


if __name__ == '__main__':
    main()
