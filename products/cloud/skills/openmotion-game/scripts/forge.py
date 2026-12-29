"""Generate, inspect and refine game GLBs on the current machine."""
import argparse
import subprocess
import sys

from forge_generate import WORKERS, resolve_blender
import local_3d_generate
import local_3d_patch


BLENDER_COMMANDS = {
    'guides': 'render_ortho_guides.py',
    'overlay': 'project_atlas.py',
    'preview': 'preview_8view.py',
}


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['generate', 'auto', 'patch', *BLENDER_COMMANDS],
                        help='Use COMMAND --help for arguments. auto is an alias for generate.')
    command = parser.parse_args(argv[:1]).command
    if command in ('generate', 'auto'):
        return local_3d_generate.main(argv[1:])
    if command == 'patch':
        return local_3d_patch.main(argv[1:])
    blender = resolve_blender()
    if not blender:
        parser.error(f'{command} requires Blender. Set BLENDER_BIN or add blender to PATH.')
    worker = WORKERS / BLENDER_COMMANDS[command]
    return subprocess.run([blender, '--background', '--factory-startup', '--python-exit-code', '1',
                           '--python', str(worker), '--', *argv[1:]]).returncode


if __name__ == '__main__':
    raise SystemExit(main())
