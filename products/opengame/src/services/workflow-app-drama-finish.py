"""Offline PCM and caption pass for drama ads, adapted from OpenTV script-to-ad finish.py.

The caller owns all decoding and encoding. Inputs and outputs are fixed names in
its private job directory. Never execute a command or open a path from the plan.
"""

import json
import math
import re
import sys
import wave
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from drama_caption_sync import align_scene


RATE = 48000
MAX_SECONDS = 12 * 15


def _clock(s, ass=False):
    scale = 100 if ass else 1000
    t, frac = divmod(round(s * scale), scale)
    minute, sec = divmod(t, 60)
    hour, minute = divmod(minute, 60)
    if ass:
        return f'{hour}:{minute:02d}:{sec:02d}.{frac:02d}'
    return f'{hour:02d}:{minute:02d}:{sec:02d},{frac:03d}'


def _normalize(x):
    """Even out speaker levels, preserving quiet consonants and pauses."""
    blocks = len(x) // 1200
    if not blocks:
        return x
    powers = (x[:blocks * 1200].reshape(blocks, -1) ** 2).mean(axis=1)
    power = powers[powers > max(1e-8, powers.max() * .005)]
    if not power.size:
        return x
    gain = min(8, .129 / np.sqrt(power.mean()))
    return .88 * np.tanh(x * (gain / .88))


def _pause(x, t, radius):
    """Move estimated subtitle cuts to nearby low-energy syllable boundaries."""
    a, b = round(max(0, t - radius) * RATE), round((t + radius) * RATE)
    n = len(x[a:b]) // 960
    if n < 3:
        return t
    e = (x[a:a+n*960].reshape(n, -1) ** 2).mean(axis=1)
    if e.max() < .00001:
        return t
    pos = a / RATE + np.arange(n) * .02 + .01
    return pos[np.argmin(e / e.max() + .23 * ((pos - t) / radius) ** 2)]


def _music(voice):
    """Write a short syncopated cue with a cadence fitted to this particular cut."""
    dur = len(voice) / RATE
    bars = max(2, round(dur * .48))
    beat = dur / (4*bars)
    rng = np.random.default_rng(92)
    mix = np.zeros_like(voice)

    def hit(pos, kind, midi=0, level=.2, pan=0, sustain=1):
        begin = round(pos * beat * RATE)
        size = min(len(mix) - begin, round(sustain * beat * RATE))
        if size < 10:
            return
        t = np.arange(size) / RATE
        w = np.pi * 2 * 440 * (2 ** ((midi-69)/12)) * t
        if kind in ('hat', 'clap'):
            noise = np.diff(rng.normal(size=size+1))
            y = noise * np.exp(-t * (51 if kind == 'hat' else 23))
            if kind == 'clap':
                y = .55*y + np.sin(t * 1220) * np.exp(-t * 30) * .58
        elif kind == 'kick':
            y = np.sin(2*np.pi * (56*t + 2.65*(1-np.exp(-42*t)))) * np.exp(-11*t)
        elif kind == 'bass':
            y = np.tanh(1.6*np.sin(w) + .5*np.sin(2*w+.25)) * np.exp(-5*t)
        elif kind == 'keys':
            y = np.sin(w + .67 * np.sin(2*w) * np.exp(-17*t)) * np.exp(-6*t)
        else:
            y = (np.sin(w + .6*np.sin(w*3.01)*np.exp(-13*t)) + .2*np.sin(w*2.01)) * np.exp(-5*t)
        y *= np.minimum(1, t * 440) * np.minimum(1, (t[-1]-t)*85)
        mix[begin:begin+size] += y[:,None] * level * np.sqrt([1-pan, 1+pan])

    chords = [(41,[57,60,64,67]),(43,[59,62,64,69]),(40,[55,59,62,67]),(45,[55,60,64,71])]
    for bar in range(bars):
        p = 4*bar
        root, chord = chords[bar % 4]
        if bar == bars-2:
            root, chord = chords[1]
        if bar == bars-1:
            hit(p, 'kick', level=.68)
            hit(p, 'bass', 36, .57, sustain=2)
            for j, note in enumerate([52, 55, 59, 62, 72]):
                hit(p+.1*j, 'keys', note, .21, .12*j-.25, 2.5)
            hit(p+.68, 'blip', 79, .14, .21, 2)
            continue
        sparse = (bar % 8 in (0, 6) or bar == bars-2)
        for pos in ([0, 2.5] if sparse else [0, 1.75, 2.5]):
            hit(p+pos, 'kick', level=.73 if pos == 0 else .52)
        for pos in ([1] if sparse else [1, 3]):
            hit(p+pos+.023, 'clap', level=.22, pan=.12)
        for j in range(8):
            if sparse and j % 2 == 0:
                continue
            hit(p+j/2+(j%2)*.045, 'hat', level=.042+(j%2)*.042, pan=(-1)**j*.32)
        for pos, delta, strength in [(0,0,.46), (1.54,12,.23), (2.5,7,.31), (3.56,12,.2)][:2 if sparse else 4]:
            hit(p+pos, 'bass', root+delta, strength, sustain=.85)
        for pos in ([.53] if sparse else [.53, 2.04, 3.52]):
            for j, note in enumerate(chord):
                hit(p + pos + j*.012, 'keys', note, .15 if pos < 1 else .11, (j-1.5)*.3, .69)
        if bar in (0, bars-3) or bar % 4 in (1,3):
            phrase = [(0,2), (.53,3), (.78,1)] if bar%4 != 3 else [(2.55,2), (3,0), (3.55,1)]
            for j, (pos, n) in enumerate(phrase):
                hit(p+pos, 'blip', chord[n]+12, .135, (-1)**j*.25, sustain=1.3)
                hit(p+pos+.37, 'blip', chord[n]+12, .034, -(-1)**j*.38, sustain=1.1)
    # Apply the template's ducking envelope one second at a time. Avoid
    # materializing song-length float64 interpolation and gain arrays.
    blocks = len(voice) // 960
    windows = voice[:blocks * 960].reshape(blocks, -1)
    energy = np.sqrt(np.einsum('ij,ij->i', windows, windows) / windows.shape[1])
    kernel = np.hanning(25)
    activity = np.convolve(np.clip(energy / .038, 0, 1), kernel / kernel.sum(), 'full')[12:12 + blocks]
    centers = np.arange(blocks) * 960 + 480
    rms = math.sqrt(np.einsum('ij,ij->', mix, mix, dtype=np.float64) / mix.size)
    level = .037 / max(rms, .0001)
    for i in range(0, len(voice), RATE):
        section = mix[i:i + RATE]
        gain = np.interp(np.arange(i, i + len(section)), centers, 1 - .46 * activity)
        section *= (level * gain)[:, None]
    tail = min(RATE, len(mix))
    mix[-tail:] *= np.linspace(1, 0, tail)[:, None]
    return mix


def _save(path, data):
    with wave.open(str(path), 'wb') as f:
        f.setparams((2, 2, RATE, len(data), 'NONE', 'not compressed'))
        for i in range(0, len(data), RATE):
            block = np.clip(data[i:i + RATE], -.96, .96)
            f.writeframesraw((block * 32767).astype('<i2').tobytes())


def _assemble_audio(folder, scenes):
    durations = [float(scene['duration']) for scene in scenes]
    if (not durations or len(durations) > 12 or sum(durations) > MAX_SECONDS
            or not all(math.isfinite(n) and .02 <= n <= 15 for n in durations)):
        raise ValueError('Invalid drama timeline duration')
    voice = np.zeros((round(sum(durations) * RATE), 2), dtype=np.float32)
    anchors = {0}
    elapsed = 0
    for i, (scene, duration) in enumerate(zip(scenes, durations), 1):
        for line in scene.get('lines', []):
            if line.get('start') is not None:
                anchors.add(round((elapsed + line['start']) * 1000))
        first = round(elapsed * RATE)
        elapsed += duration
        anchors.add(round(elapsed * 1000))
        segment = voice[first:round(elapsed * RATE)]
        pcm = np.fromfile(folder / f'{i:02d}.f32', dtype='<f4', count=2 * len(segment)).reshape(-1, 2)
        if len(pcm):
            segment[:len(pcm)] = _normalize(pcm)
        ramp = np.linspace(0, 1, 400)[:, None]
        segment[:400] *= ramp
        segment[-400:] *= ramp[::-1]
    return voice, anchors


def _align_cues(raw, voice, anchors):
    """Keep edit and speaker boundaries; move only adjacent phrase cuts to pauses."""
    cues = []
    for entry in raw:
        text = entry['text'].replace('\r\n', '\n').replace('\r', '\n')
        if not text.strip():
            continue
        start = max(0, float(entry['start']))
        end = min(len(voice) / RATE, float(entry['end']))
        if not start < end:
            raise ValueError('Invalid drama caption duration')
        if cues:
            prev_start, prev_end, prev_text = cues[-1]
            if start <= prev_start:
                raise ValueError('Invalid drama caption order')
            if abs(start - prev_end) < .001 and round(start * 1000) not in anchors:
                radius = min(.20, .28 * (start - prev_start), .28 * (end - start))
                start = _pause(voice, start, radius)
                prev_end = start
            cues[-1] = prev_start, min(prev_end, start), prev_text
        cues.append((start, end, text))
    return cues


def _captions(folder, cues, plan):
    font = re.sub(r'[^\w .-]', '', plan.get('font') or '')[:100].strip() or 'Noto Sans CJK SC'
    width, height = plan['width'], plan['height']
    wide = plan.get('aspectRatio') == '16:9'
    size, bottom = (60, 90) if wide else (76, 425)
    res_y = 1080 if wide else max(1920, round(1080 * height / width))
    res_x = round(res_y * width / height)
    keywords = sorted(filter(None, plan.get('keywords', [])), key=len, reverse=True)
    accents = [re.escape(k) for k in keywords]
    accents.append(r'[$€£¥￥]?\d+(?:[.,块]\d+)*(?:元购|块钱|元|克|斤|折|[%％])?')
    accent = re.compile('|'.join(accents))
    ass = [f"""[Script Info]
ScriptType: v4.00+
PlayResX: {res_x}
PlayResY: {res_y}
ScaledBorderAndShadow: yes
WrapStyle: 2
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Voice,{font},{size},&H00FFFFFF,&H00FFFFFF,&H000C0A0A,&H65070504,-1,0,0,0,100,100,1,0,1,5,3,2,64,64,{bottom},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"""]
    srt = []
    escape = str.maketrans({'{': '｛', '}': '｝', '\\': '＼', '\0': ' '})
    for i, (start, end, phrase) in enumerate(cues, 1):
        srt.append(f'{i}\n{_clock(start)} --> {_clock(end)}\n{phrase}\n')
        display = phrase.translate(escape)
        display = accent.sub(lambda m: r'{\1c&H42DDFF&}' + m[0] + r'{\r}', display, count=1)
        display = display.replace('\n', r'\N')
        ass.append(f'Dialogue: 0,{_clock(start, True)},{_clock(end, True)},Voice,,0,0,0,,'
                   + r'{\fad(40,45)}' + display)
    (folder / 'subs.srt').write_text('\n'.join(srt), encoding='utf-8')
    (folder / 'captions.ass').write_text('\n'.join(ass) + '\n', encoding='utf-8')


def finish(folder):
    plan = json.loads((folder / 'finish.json').read_text(encoding='utf-8'))
    voice, anchors = _assemble_audio(folder, plan['scenes'])
    cues = _align_cues(plan.get('cues', []), voice, anchors)
    start = first = 0
    for scene in plan['scenes']:
        end = start + scene['duration']
        stop = first
        while stop < len(cues) and cues[stop][1] <= end + .001:
            stop += 1
        if first < stop and cues[first][0] >= start - .001:
            segment = voice[round(start * RATE):round(end * RATE)]
            cues[first:stop] = align_scene(cues[first:stop], segment, start)
        start, first = end, stop
    _captions(folder, cues, plan)
    _save(folder / 'clean.wav', voice)
    if plan.get('music', True):
        voice += _music(voice)
    _save(folder / 'film.wav', voice)


if __name__ == '__main__':
    finish(Path.cwd())
