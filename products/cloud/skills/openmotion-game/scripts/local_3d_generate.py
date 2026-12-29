"""Choose an installed image-to-3D workflow and generate a local GLB."""

import argparse
import json
import math
from pathlib import Path
import subprocess
import sys

from forge_device import inspect_runtimes
from forge_generate import execute, resolve_blender


def choose_plan(runtimes, *, engine='auto', fast=False, views=None, calibrated_views=None):
    order = ('triposr', 'hunyuan') if fast else ('hunyuan', 'triposr')
    candidates = order if engine == 'auto' else (engine,)
    skipped = {}
    for name in candidates:
        runtime = runtimes[name]
        backend = runtime['backend']
        memory = runtime['memory_gib']
        if not runtime['ready']:
            skipped[name] = runtime['reason']
            continue
        if name == 'hunyuan':
            if backend != 'mps' or memory is None or memory < 32:
                skipped[name] = 'Local MLX Paint requires Apple Silicon; this profile targets 32 GiB or more.'
                continue
            reduced = fast or memory < 48
            resolution = 192 if reduced else 256
        else:
            if backend not in ('cpu', 'mps', 'cuda'):
                skipped[name] = 'The TripoSR interpreter reported no supported compute backend.'
                continue
            available = runtime.get('free_gib') if backend == 'cuda' else memory
            if available is None:
                available = memory
            if backend == 'cuda' and available is not None and available < 5.5:
                skipped[name] = 'Insufficient available CUDA memory for this TripoSR profile (about 6 GB).'
                continue
            reduced = fast or backend == 'cpu' or available is None or available < (8 if backend == 'cuda' else 16)
            resolution = 128 if reduced else 192
        fusion = bool(calibrated_views)
        bake_atlas = name == 'hunyuan' or fusion or not runtime.get('runner')
        shape_views = ['front', *(views or {})] if name == 'hunyuan' else ['front']
        return {
            'engine': name,
            'weights': 'Hunyuan3D-2mv + Hunyuan3D-Paint v2.0' if name == 'hunyuan' else 'TripoSR',
            'backend': backend, 'memory_gib': memory,
            'resolution': resolution,
            'texture_size': (512 if reduced else 1024) if bake_atlas else None,
            'triangles': (20000 if reduced else 40000) if bake_atlas else None,
            'shape_views': shape_views, 'unused_shape_views': list(views or {}) if name == 'triposr' else [],
            'fusion': fusion, 'fusion_views': list(calibrated_views or {}), 'skipped': skipped,
        }
    details = ' '.join(f'{name}: {reason}' for name, reason in skipped.items())
    raise ValueError(f'No eligible local generation workflow. {details}')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('front', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--engine', choices=('auto', 'hunyuan', 'triposr'), default='auto')
    parser.add_argument('--fast', action='store_true', help='Prefer TripoSR and use the lower mesh and texture budgets.')
    parser.add_argument('--plan', action='store_true', help='Print the selected workflow without generating files.')
    for direction in ('back', 'left', 'right'):
        parser.add_argument('--' + direction, type=Path, help='Additional artwork for multiview shape generation.')
    for direction in ('front', 'back', 'left', 'right'):
        parser.add_argument('--calibrated-' + direction, type=Path, help='Aligned orthographic texture guide.')
    parser.add_argument('--yaw', type=float, default=0, help='Model rotation in degrees used for calibration.')
    parser.add_argument('--ortho-scale', type=float, default=1.25)
    parser.add_argument('--center-z', type=float, default=.5)
    args = parser.parse_args(argv)
    views = {k: getattr(args, k) for k in ('back', 'left', 'right') if getattr(args, k)}
    guides = {k: getattr(args, 'calibrated_' + k) for k in ('front', 'back', 'left', 'right')
              if getattr(args, 'calibrated_' + k)}
    for path in [args.front, *views.values(), *guides.values()]:
        if not path.is_file():
            parser.error(f'Missing input image: {path}')
    if args.output.suffix.lower() != '.glb':
        parser.error('Choose a .glb output path.')
    if not all(map(math.isfinite, (args.yaw, args.ortho_scale, args.center_z))) or args.ortho_scale <= 0:
        parser.error('Calibration needs finite values and a positive orthographic scale.')
    runtimes = inspect_runtimes()
    try:
        plan = choose_plan(runtimes, engine=args.engine, fast=args.fast, views=views, calibrated_views=guides)
        if guides and not resolve_blender():
            raise ValueError('Calibrated fusion requires Blender. Set BLENDER_BIN or install Blender.')
    except ValueError as exc:
        parser.exit(2, f'{exc}\n')
    print(json.dumps(plan, indent=2), flush=True)
    if args.plan:
        return 0
    if args.output.exists():
        parser.error(f'Output already exists: {args.output}')
    calibration = {'yaw': args.yaw, 'ortho_scale': args.ortho_scale, 'center_z': args.center_z}
    try:
        execute(plan, runtimes, args.front, args.output, views, guides, calibration)
    except subprocess.CalledProcessError as exc:
        parser.exit(1, f'{plan["engine"]} worker failed with exit status {exc.returncode}.\n')
    except (ValueError, OSError) as exc:
        parser.exit(1, f'Generation failed: {exc}\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
