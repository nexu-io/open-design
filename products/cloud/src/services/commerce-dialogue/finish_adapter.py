"""Worker boundary for the commerce-dialogue template's finish.assemble."""

import importlib.util
import json
import math
from pathlib import Path
import re
import signal
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from drama_caption_sync import align_scene

# Python -I ignores both the job directory and PYTHONPATH.
spec = importlib.util.spec_from_file_location('commerce_finish', Path(__file__).with_name('finish.py'))
template = importlib.util.module_from_spec(spec)
spec.loader.exec_module(template)
_original_audio = template._scene_audio


def _studio_audio(folder, index, scene, path, length, native, offset, cues, progress, keywords=()):
    first = len(cues)
    samples = _original_audio(folder, index, scene, path, length, native, offset, cues, progress, keywords)
    if native:
        cues[first:] = align_scene(cues[first:], samples, offset)
    return samples


def _stop(*_):
    # Let subprocess.run terminate its child when the worker deadline expires.
    raise TimeoutError('Drama finishing deadline exceeded.')


def _run_media(tool, *args, cwd=None, data=None):
    """Only allow the template's local probing, PCM decoding and two-output encode."""
    if data is not None or tool not in ('ffprobe', 'ffmpeg'):
        raise ValueError('Unsupported template operation.')
    if tool == 'ffprobe':
        command = [tool, '-protocol_whitelist', 'file', *args]
        timeout = 15
    else:
        encode = '-filter_complex' in args
        timeout = 300 if encode else 30
        command = [tool]
        for i, arg in enumerate(args):
            if arg == '-i':
                command.extend(['-protocol_whitelist', 'file'])
            if i and args[i - 1] == '-filter_complex':
                for fonts in ('/app/fonts/noto', '/app/fonts'):
                    if Path(fonts).is_dir():
                        arg = arg.replace('ass=filename=captions.ass', 'ass=filename=captions.ass:fontsdir=' + fonts)
                        break
            command.append(arg)
        if not encode:
            command[1:1] = ['-nostdin', '-threads', '2']
            command[-1:-1] = ['-t', '16']
    result = subprocess.run(command, cwd=cwd, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(tool + ' failed. ' + result.stderr.decode(errors='replace').strip()[-650:])
    return result.stdout


def main():
    folder = Path.cwd()
    if any((folder / name).exists() for name in ('picture.json', 'captions.json', 'voices')):
        raise ValueError('Reviewed edits from a different take cannot be reused.')
    plan = json.loads((folder / 'finish.json').read_text(encoding='utf8'))
    scenes = plan['scenes']
    if not 1 <= len(scenes) <= 12:
        raise ValueError('Invalid clip count.')
    for scene in scenes:
        length = scene['duration']
        if not math.isfinite(length) or not 1 <= length <= 15:
            raise ValueError('Invalid clip duration.')
        for line in scene['lines']:
            # The original ASS writer escapes braces and backslashes. Remove
            # control characters that could otherwise break an event line.
            line['text'] = re.sub(r'[\x00-\x1f\x7f]', ' ', line['text'])
    plan['font'] = re.sub(r'[^\w .-]', '', plan.get('font') or '')[:100].strip() or 'Noto Sans CJK SC'
    template._run = _run_media
    template._scene_audio = _studio_audio
    film = template.assemble(folder, plan, progress=lambda _: None)
    film.replace(folder / 'final.mp4')


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, _stop)
    main()
