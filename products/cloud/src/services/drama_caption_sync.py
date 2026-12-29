"""Caption timing against the isolated source audio, before the music mix."""
import re

import numpy as np

STEP = .02
RATE = 48000


def _runs(mask):
    edges = np.diff(np.r_[0, mask, 0])
    return zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1))


def _speech_windows(samples):
    """Find sustained speech-band energy. Abstain on silence and flat noise."""
    block = round(RATE * STEP)
    count = len(samples) // block
    if count < 20:
        return []
    frames = samples[:count * block].reshape(count, block, 2)
    # Use the louder channel to tolerate panning and phase-opposed stereo.
    channel = np.argmax(np.mean(frames ** 2, axis=(0, 1)))
    spectrum = np.fft.rfft(frames[:, :, channel] * np.hanning(block), axis=1)
    # 150–3400 Hz. Reject low rumbles, air noise and quiet breaths.
    energy = (np.abs(spectrum[:, 3:69]) ** 2).sum(axis=1) / block ** 2
    db = 10 * np.log10(energy + 1e-10)
    floor, peak = np.percentile(db, [10, 90])
    if peak < -52 or peak - floor < 13:
        return []
    threshold = np.clip(floor + .42 * (peak - floor), peak - 20, peak - 11)
    active = db >= threshold
    for i, j in _runs(~active):
        if i and j < count and j - i < 7:
            active[i:j] = True
    for i, j in _runs(active):
        isolated = not active[max(0, i - 20):i].any() and not active[j:j + 20].any()
        if j - i < 5 or (j - i < 15 and db[i:j].max() < peak - (4 if isolated else 6)):
            active[i:j] = False
    if not .24 <= active.mean() <= .98:
        return []
    return [(a * STEP, b * STEP) for a, b in _runs(active)]


def _weight(text):
    # Spoken units instead of display width. Punctuation pauses belong to the
    # gaps in the actual waveform, so they shouldn't also be charged as speech.
    tokens = re.findall(r'[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]|\d+|[^\W\d_]+', text)
    return max(1, sum(len(t) if t.isdigit() else 1 for t in tokens))


def align_scene(cues, samples, offset):
    """Map cue boundaries to cumulative voiced time without changing the media.

    An inferred cut can snap to the two sides of a pause. Long reaction shots
    then carry no dialogue. Leave the baseline alone when the fit is unreliable.
    All incoming and outgoing timestamps are absolute, samples are scene-local.
    """
    if not cues:
        return cues
    windows = _speech_windows(samples)
    if not windows:
        return cues
    duration = len(samples) / RATE
    speech = np.cumsum([end - start for start, end in windows])
    weights = np.cumsum([_weight(text) for _, _, text in cues])
    cuts = speech[-1] * weights / weights[-1]
    if speech[-1] < .24 * len(cues):
        return cues

    # The first and last audible regions may be separated from the shot edges
    # by a lead-in or a reaction. Keep a little room around consonants.
    start = max(0., windows[0][0] - .07)
    result = []
    for i, (a, b, text) in enumerate(cues):
        if i + 1 == len(cues):
            end = min(duration, windows[-1][1] + .12)
            following = end
        else:
            target = cuts[i]
            left = target - (cuts[i - 1] if i else 0)
            right = cuts[i + 1] - target
            radius = min(.5, .55 * min(left, right))
            candidates = []
            for k, mark in enumerate(speech[:-1]):
                distance = abs(target - mark)
                if distance <= radius:
                    gap = windows[k + 1][0] - windows[k][1]
                    candidates.append((distance - min(.28, gap * .37), k))
            if candidates:
                _, k = min(candidates)
                stop, resume = windows[k][1], windows[k + 1][0]
                middle = (stop + resume) / 2
                end = min(middle, stop + .12)
                following = max(middle, resume - .07)
            else:
                # There is no reliable pause at this word boundary. Interpolate
                # inside the voiced interval, never through a long silence.
                k = np.searchsorted(speech, target)
                end = following = windows[k][1] - (speech[k] - target)
        if (end - start < min(.32, .7 * (b - a)) or
                max(abs(offset + start - a), abs(offset + end - b)) > 2.25):
            return cues
        result.append((offset + float(start), offset + float(end), text))
        start = following
    return result
