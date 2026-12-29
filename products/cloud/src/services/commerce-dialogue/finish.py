"""Offline finishing for short dialogue ads. Requires FFmpeg with libass, ffprobe and NumPy."""
from fractions import Fraction
import json
from pathlib import Path
import re
import subprocess
import tempfile
import unicodedata
import wave

import numpy as np

RATE = 48000
PUNCT = '，。、；：,.!?！？…;:،؛؟'
ROW_WIDTH = 12.3
AMOUNT = r'[$€£¥￥]?\d+(?:[.,]\d+)*(?:块\d+|块钱|分钱|元|块|折|斤|克|[%％$€£¥￥])?'


def _run(*args, cwd=None, data=None):
    p = subprocess.run(args, input=data, capture_output=True, cwd=cwd)
    if p.returncode:
        err = p.stderr.decode(errors='replace').strip()[-650:]
        raise RuntimeError(f'{args[0]} 执行失败。{err}')
    return p.stdout


def _probe(path):
    info = json.loads(_run('ffprobe', '-v', 'error', '-show_streams', '-show_format',
                           '-of', 'json', path))
    v = next(s for s in info['streams'] if s['codec_type'] == 'video')
    return (v['width'], v['height'], Fraction(v['avg_frame_rate']),
            float(v.get('duration', info['format']['duration'])),
            any(s['codec_type'] == 'audio' for s in info['streams']))


def _units(s):
    return sum(.58 if c.isascii() else 1 for c in s)


def _keywords(values):
    """Use literal phrases supplied by this plan, longest first for nested names."""
    if isinstance(values, str):
        values = re.split('[,，、]+', values)
    return sorted({k.strip() for k in values or () if isinstance(k, str) and k.strip()},
                  key=len, reverse=True)


def _protected_cuts(text, keywords):
    """Mark cuts before stripping punctuation so decimals and literal names survive."""
    blocked = {i for i, ch in enumerate(text) if i and (
        unicodedata.category(ch).startswith('M') or ch == '\u200d' or text[i-1] == '\u200d'
        or '\U0001f3fb' <= ch <= '\U0001f3ff')}
    patterns = [AMOUNT] + [re.escape(word) for word in _keywords(keywords)]
    for pattern in patterns:
        for term in re.finditer(pattern, text):
            if _units(term[0]) <= ROW_WIDTH:
                blocked.update(range(term.start() + 1, term.end()))
    return blocked


def _chunks(text, keywords=()):
    """Prefer clause and word boundaries within the portrait caption width."""
    trim = ' ，。、；：,.'
    text = re.sub(r'\s+', ' ', text).strip(trim)
    blocked = _protected_cuts(text, keywords)
    length = len(text)
    out = []
    while _units(text) > ROW_WIDTH:
        def rank(i):
            before, after = text[:i], text[i:]
            penalty = abs(_units(before) - 9.7) + 1.8 * max(0, 4 - _units(after))
            if before[-1] in PUNCT:
                penalty -= 13 if before[-1] in '。！？!?；;؟' else 10
            if after[0] in PUNCT:
                penalty += 9
            if all((c.isalnum() or unicodedata.category(c).startswith('M'))
                   and unicodedata.east_asian_width(c) not in 'WF'
                   for c in (before[-1], after[0])):
                penalty += 20
            # Very short rows are preferable to splitting a name that fits on the next row.
            return (length - len(text) + i in blocked, penalty + (6 if i < 3 else 0))
        cuts = []
        for i in range(1, len(text)):
            if _units(text[:i]) > ROW_WIDTH:
                break
            cuts.append(i)
        n = min(cuts, key=rank)
        out.append(text[:n].rstrip(trim))
        text = text[n:].lstrip(trim)
    return [s for s in out + [text] if s]


def _clock(s, ass=False):
    scale = 100 if ass else 1000
    t, frac = divmod(round(s * scale), scale)
    minute, sec = divmod(t, 60)
    hour, minute = divmod(minute, 60)
    if ass:
        return f'{hour}:{minute:02d}:{sec:02d}.{frac:02d}'
    return f'{hour:02d}:{minute:02d}:{sec:02d},{frac:03d}'


def _captions(path, cues, plan):
    font = re.sub(r'[,\r\n]', '', str(plan.get('font', 'Hiragino Sans GB W6')))
    wide = plan.get('aspectRatio') == '16:9'
    res_x, res_y, size, bottom = (1920, 1080, 60, 90) if wide else (1080, 1920, 76, 425)
    pattern = [re.escape(k) for k in _keywords(plan.get('keywords'))]
    accent = re.compile('|'.join(pattern + [AMOUNT]))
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
    for i, (start, end, phrase) in enumerate(cues, 1):
        srt.append(f'{i}\n{_clock(start)} --> {_clock(end)}\n{phrase}\n')
        display = phrase.translate(str.maketrans({'{': '｛', '}': '｝', '\\': '＼'}))
        display = accent.sub(lambda m: r'{\1c&H42DDFF&}' + m[0] + r'{\r}', display, count=1)
        ass.append(f'Dialogue: 0,{_clock(start, True)},{_clock(end, True)},Voice,,0,0,0,,'
                   + r'{\fad(40,45)}' + display)
    (path / 'subs.srt').write_text('\n'.join(srt), encoding='utf-8')
    (path / 'captions.ass').write_text('\n'.join(ass) + '\n', encoding='utf-8')


def _decode(path):
    buf = _run('ffmpeg', '-v', 'error', '-i', path, '-vn', '-ar', str(RATE),
               '-ac', '2', '-f', 'f32le', '-')
    return np.frombuffer(buf, dtype='<f4').reshape(-1, 2)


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


def _trim(x):
    idx = np.flatnonzero(abs(x).max(axis=1) > .003)
    if not idx.size:
        raise ValueError('配音文件无有效声音。')
    return x[max(0, idx[0] - 1400):idx[-1] + 2800]


def _fit(x, ratio):
    if .995 <= ratio <= 1.005:
        return x
    filters = []
    while ratio > 2:
        filters.append('atempo=2')
        ratio /= 2
    filters.append('atempo=' + str(ratio))
    buf = _run('ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(RATE), '-ac', '2',
               '-i', '-', '-af', ','.join(filters), '-f', 'f32le', '-',
               data=x.astype('<f4').tobytes())
    return np.frombuffer(buf, dtype='<f4').reshape(-1, 2)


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


def _scene_audio(folder, i, scene, path, length, native, offset, cues, progress, keywords=()):
    lines = [ln for ln in scene['lines'] if ln['text'].strip()]
    clips = []
    for j in range(1, len(lines) + 1):
        files = [folder / 'voices' / f'{i:02d}-{j:02d}.{ext}' for ext in ('mp3', 'wav', 'm4a')]
        file = next((p for p in files if p.is_file()), None)
        clips.append(_trim(_decode(file)) if file else None)
    dub = any(c is not None for c in clips)
    if dub and not all(c is not None for c in clips):
        raise ValueError(f'第 {i} 段只提供了部分台词的配音，请检查 voices 内的文件编号。')
    out = np.zeros((round(length * RATE), 2), np.float32)
    if not dub and native:
        x = _decode(path)[:len(out)]
        out[:len(x)] = _normalize(x)
    if lines and not dub and abs(out).max() < .003:
        progress(f'注意，第 {i} 段没有有效配音或原声，保留字幕。')

    # Exact time anchors take precedence. Subdivide the interval between consecutive anchors.
    anchors = {j: float(ln['start']) for j, ln in enumerate(lines) if ln.get('start') is not None}
    anchors.setdefault(0, .08)
    anchors[len(lines)] = length
    for j, ln in enumerate(lines):
        if ln.get('end') is not None:
            anchors.setdefault(j+1, float(ln['end']))
    marks = sorted(anchors)
    for start, stop in zip(marks, marks[1:]):
        a = anchors[start]
        end_mark = lines[stop-1].get('end')
        b = float(end_mark) if end_mark is not None else anchors[stop]
        if not 0 <= a < b <= anchors[stop] + .001 or b > length + .04:
            raise ValueError(f'第 {i} 段的台词时间越界或重叠，请检查 start 和 end。')
        b = min(b, length)
        if dub:
            durations = np.array([len(x) / RATE for x in clips[start:stop]])
            available = (b-a) - min((b-a)*.07, .10 * (stop-start))
            speed = max(.94, durations.sum() / available)
            if speed > 1.25:
                progress(f'第 {i} 段台词偏密，局部配音调速至 {speed:.2f} 倍。')
            takes = [_fit(x, speed) for x in clips[start:stop]]
            spans = [len(x) / RATE for x in takes]
            delay = max(0, b-a-sum(spans)) / ((stop-start-1) + .7)
            t = a
            for n, take in enumerate(takes):
                idx = round(t * RATE)
                end = min(round(b * RATE), idx + len(take))
                if end > idx:
                    sample = _normalize(take[:end-idx])
                    fade = np.linspace(0, 1, min(len(sample)//2, 240))[:, None]
                    if len(fade):
                        sample = sample.copy()
                        sample[:len(fade)] *= fade
                        sample[-len(fade):] *= fade[::-1]
                    out[idx:end] = sample
                t += spans[n] + delay
            boundaries = [a] + list(a + np.cumsum(spans) + delay * np.arange(1, len(takes)+1))
            boundaries[-1] = b
        else:
            weights = [len(ln['text']) + 1 for ln in lines[start:stop]]
            boundaries = [a] + list(a + np.cumsum(weights) / sum(weights) * (b-a))
            for j in range(1, len(boundaries)-1):
                t = boundaries[j]
                boundaries[j] = _pause(out, t, min(.36, .3*(t-boundaries[j-1]), .3*(boundaries[j+1]-t)))
        for j, ln in enumerate(lines[start:stop]):
            t, end = boundaries[j:j+2]
            if dub:
                end = min(end, t + spans[j] + .15)
            words = _chunks(ln['text'], keywords)
            if not words:
                continue
            sizes = [len(word) for word in words]
            ends = t + np.cumsum(sizes) / sum(sizes) * (end-t)
            for k, word in enumerate(words):
                until = ends[k]
                if k < len(words)-1:
                    until = _pause(out, until, min(.20, .28*(until-t), .28*(ends[k+1]-until)))
                cues.append((offset + t, offset + until, word))
                t = until
    ramp = np.linspace(0, 1, 400)[:, None]
    out[:400] *= ramp
    out[-400:] *= ramp[::-1]
    return out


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
    # Smooth music dips below dialogue, with modest lift during reaction beats.
    blocks = len(voice) // 960
    energy = np.sqrt((voice[:blocks*960].reshape(blocks, -1)**2).mean(axis=1))
    kernel = np.hanning(25)
    activity = np.convolve(np.clip(energy/.038, 0, 1), kernel/kernel.sum(), 'same')
    gain = np.interp(np.arange(len(voice)), np.arange(blocks)*960 + 480, 1 - .46*activity)
    mix *= (.037 / max(np.sqrt(np.mean(mix**2)), .0001)) * gain[:,None]
    mix[-RATE:] *= np.linspace(1, 0, RATE)[:,None]
    return mix


def _save(path, data):
    with wave.open(str(path), 'wb') as f:
        f.setparams((2, 2, RATE, 0, 'NONE', 'not compressed'))
        f.writeframes((np.clip(data,-.96,.96) * 32767).astype('<i2').tobytes())


def assemble(folder, plan, progress=print):
    """Produce clean.mp4, subs.srt, film.mp4. Set plan['music']=False for no added music."""
    folder = Path(folder).resolve()
    scenes = plan['scenes']
    # A post editor may place reviewed per-phrase cue times next to the raw clips.
    # These never change the dialogue or the generation fingerprints.
    reviewed = folder / 'captions.json'
    if reviewed.is_file():
        from copy import deepcopy
        import hashlib
        overrides = json.loads(reviewed.read_text())
        scenes = deepcopy(scenes)
        for i, scene in enumerate(scenes, 1):
            meta = overrides.get(str(i))
            if not meta or (folder/'voices').is_dir():continue
            filename=folder/f'{i:02d}.mp4'
            if hashlib.sha256(filename.read_bytes()).hexdigest()!=meta['sha256']:continue
            words=lambda t:re.sub(r'[\W_]+','',t)
            if words(''.join(l['text'] for l in scene['lines']))!=words(''.join(x[2] for x in meta['cues'])):
                raise ValueError('精校字幕和脚本不符。')
            scene['lines']=[dict(start=a,end=b,text=w) for a,b,w in meta['cues']]
    sources = [folder / f'{i+1:02d}.mp4' for i in range(len(scenes))]
    meta = [_probe(f) for f in sources]
    width, height, rate = meta[0][:3]
    frame = plan.get('aspectRatio', '9:16')
    if frame not in ('9:16', '16:9'):
        raise ValueError('Invalid video aspect ratio.')
    target = 16/9 if frame == '16:9' else 9/16
    if not 12 <= rate <= 60 or rate.denominator > 1001:
        rate = Fraction(24, 1)
    cues, tracks, filters = [], [], []
    total = 0
    args = ['ffmpeg','-nostdin','-y','-loglevel','error','-filter_complex_threads','2']
    for i, (scene, src, (w, h, fps, dur, native)) in enumerate(zip(scenes, sources, meta)):
        frames = round(float(scene['duration']) * rate)
        length = float(frames / rate)
        if abs(w/h - target) > .025 or dur < length - .65:
            raise ValueError(f'第 {i+1} 段视频比例或时长不符合分镜。')
        tracks.append(_scene_audio(folder, i+1, scene, src, length, native, total, cues, progress,
                                   plan.get('keywords', ())))
        args += ['-threads', '2', '-i', str(src)]
        filters.append(f'[{i}:v]setpts=PTS-STARTPTS,fps={rate},scale={width}:{height},setsar=1,'
                       f'format=yuv420p,tpad=stop_mode=clone:stop_duration=1,trim=end_frame={frames}[v{i}]')
        total += length
    n = len(scenes)
    edit_file=folder/'picture.json'
    if edit_file.exists():
        # Picture-only inserts are confined to the reviewed source frames.
        import hashlib
        spec=json.loads(edit_file.read_text())
        if (spec['fps']!=rate or
            [hashlib.sha256(f.read_bytes()).hexdigest() for f in sources]!=spec['sources']):
            raise ValueError('剪辑清单与素材不匹配。')
        events=spec['cuts']
        if sum(row[3] for row in events)!=round(total*rate):raise ValueError('剪辑长度有误。')
        for idx in range(n):
            labels=[f'[src{j}]' for j,row in enumerate(events) if row[0]==idx+1]
            if not labels:raise ValueError('清单缺少源段。')
            filters.append(f'[v{idx}]split={len(labels)}'+''.join(labels))
        for j,(src,begin,stop,frames) in enumerate(events):
            if not (0<=begin<stop<=round(scenes[src-1]['duration']*rate) and frames>0):
                raise ValueError('画面剪辑越界。')
            filters.append(f'[src{j}]trim=start_frame={begin}:end_frame={stop},'
                           f'settb=AVTB,setpts=(PTS-STARTPTS)*{frames}/{stop-begin},fps={rate},'
                           f'tpad=stop_mode=clone:stop_duration=0.2,trim=end_frame={frames},setpts=PTS-STARTPTS[e{j}]')
        labels=''.join(f'[e{i}]' for i in range(len(events)))
        filters.append(labels+f'concat=n={len(events)}:v=1:a=0,split=2[clean][base]')
    else:
        filters.append(''.join(f'[v{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=0,split=2[clean][base]')
    filters.append('[base]ass=filename=captions.ass[film]' if cues else '[base]null[film]')
    with tempfile.TemporaryDirectory(prefix='post-', dir=folder) as temp:
        work = Path(temp)
        _captions(work, cues, plan)
        voice = np.concatenate(tracks)
        _save(work / 'clean.wav', voice)
        if plan.get('music', True):
            progress('根据对白节奏混入轻配乐，保留独立的无配乐版本。')
            voice += _music(voice)
        _save(work / 'film.wav', voice)
        args += ['-i','clean.wav','-i','film.wav','-filter_complex',';'.join(filters)]
        for i, name in enumerate(('clean','film')):
            args += ['-map',f'[{name}]','-map',f'{n+i}:a', '-c:v','libx264','-threads:v','4',
                     '-preset','veryfast','-crf','17','-r',str(rate),'-c:a','aac','-b:a','192k',
                     '-movflags','+faststart', name + '.mp4']
        progress(f'合并 {n} 段，共 {total:.1f} 秒，导出高清画面与 {len(cues)} 条字幕。')
        _run(*args, cwd=work)
        for name in ('film.mp4', 'clean.mp4'):
            w, h, _, seconds, has_audio = _probe(work / name)
            if (w,h) != (width,height) or not has_audio or abs(seconds-total) > .09:
                raise RuntimeError(f'{name} 的音轨、尺寸或时长异常。')
        for name in ('subs.srt','clean.mp4','film.mp4'):
            (work / name).replace(folder / name)
    return folder / 'film.mp4'
