"""Rebuild a part from local reference views and join it to a static or skinned mesh."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

from forge_device import inspect_runtimes
from forge_generate import WORKERS, execute, resolve_blender
from local_3d_generate import choose_plan


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--placement', type=Path, required=True,
                        help='Corresponding landmarks and a local attachment ring, in Blender world metres.')
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--front', type=Path, help='Isolated, high-resolution front view of the part.')
    source.add_argument('--donor', type=Path, help='An already reconstructed part with its attachment overlap.')
    source.add_argument('--preview-region', action='store_true',
                        help='Export a rotatable GLB of the base mesh with the replacement region in orange.')
    for name in ('back', 'left', 'right'):
        parser.add_argument('--' + name, type=Path)
    parser.add_argument('--engine', default='auto', choices=('auto', 'hunyuan', 'triposr'))
    parser.add_argument('--fast', action='store_true')
    parser.add_argument('--keep-donor', type=Path, help='Keep the generated patch even if registration fails.')
    parser.add_argument('--plan', action='store_true', help='Show the local workflow without writing output.')
    args = parser.parse_args(argv)
    views = {name: getattr(args, name) for name in ('back', 'left', 'right') if getattr(args, name)}
    if not args.front and (views or args.keep_donor or args.fast or args.engine != 'auto'):
        parser.error('Image views, generation options and --keep-donor require --front.')
    for path in (args.base, args.placement, args.donor, args.front, *views.values()):
        if path and not path.is_file():
            parser.error(f'Missing input: {path}')
    if args.base.suffix.lower() != '.glb' or (args.donor and args.donor.suffix.lower() != '.glb'):
        parser.error('Base and donor meshes must be GLB files.')
    for path in (args.output, args.keep_donor):
        if path and (path.suffix.lower() != '.glb' or os.path.lexists(path)):
            parser.error(f'Choose an unused .glb output filename: {path}')
    if args.keep_donor and args.keep_donor.resolve() == args.output.resolve():
        parser.error('Choose different paths for the generated donor and the joined mesh.')
    try:
        placement = json.loads(args.placement.read_text(encoding='utf-8'))
        if not isinstance(placement, dict) or 'collar' not in placement:
            raise ValueError('Placement requires a collar object.')
        if not args.preview_region and 'landmarks' not in placement:
            raise ValueError('Fitting a donor requires matching landmarks.')
        blender = resolve_blender()
        if not blender:
            raise ValueError('The local join requires Blender. Set BLENDER_BIN or configure the forge path.')
        runtimes = inspect_runtimes() if args.front else None
        generation = choose_plan(runtimes, engine=args.engine, fast=args.fast, views=views) if args.front else None
        print(json.dumps({'base': str(args.base), 'donor': str(args.donor) if args.donor else None,
                          'preview_region': args.preview_region,
                          'generation': generation, 'placement': str(args.placement), 'output': str(args.output)},
                         indent=2), flush=True)
        if args.plan:
            return 0
        stitch = [blender, '-b', '--factory-startup', '--python-exit-code', '1',
                  '-P', str(WORKERS / 'stitch_part.py'), '--',
                  '--base', str(args.base.resolve()), '--placement', str(args.placement.resolve())]
        if args.preview_region:
            subprocess.run([*stitch, '--preview-region', '--output', str(args.output.resolve())], check=True)
            return 0
        if generation:
            subprocess.run([*stitch, '--preflight'], check=True)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='.forge-part-', dir=args.output.parent) as directory:
            scratch = Path(directory)
            donor = args.donor
            if generation:
                donor = args.keep_donor or (scratch / 'generated.glb')
                execute(generation, runtimes, args.front, donor, views, {}, {})
            joined = scratch / 'joined.glb'
            subprocess.run([*stitch, '--patch', str(donor.resolve()), '--output', str(joined)], check=True)
            # Publish only a finished mesh and refuse concurrent overwrites.
            os.link(joined, args.output)
        print(json.dumps({'output': str(args.output.resolve())}), flush=True)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f'{error}\n')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
