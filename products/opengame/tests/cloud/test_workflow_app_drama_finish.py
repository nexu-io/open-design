"""Run with python3 -B tests/cloud/test_workflow_app_drama_finish.py (requires NumPy)."""

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import wave

import numpy as np


SCRIPT = Path(__file__).resolve().parents[2] / 'src/services/workflow-app-drama-finish.py'
SPEC = importlib.util.spec_from_file_location('drama_finish', SCRIPT)
post = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(post)
RATE = post.RATE


class DramaFinishTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)

    def render(self, tracks, **options):
        plan = dict(width=720, height=1280, scenes=[dict(duration=2, lines=[]) for _ in tracks])
        plan.update(options)
        for number, track in enumerate(tracks, 1):
            track.astype('<f4').tofile(self.folder / f'{number:02d}.f32')
        (self.folder / 'finish.json').write_text(json.dumps(plan), encoding='utf-8')
        post.finish(self.folder)

    def audio(self, name):
        with wave.open(str(self.folder / name), 'rb') as f:
            self.assertEqual((f.getnchannels(), f.getframerate(), f.getsampwidth()), (2, RATE, 2))
            return np.frombuffer(f.readframes(f.getnframes()), '<i2').reshape(-1, 2)

    def test_normalizes_each_clip_fades_edits_and_preserves_clean_output(self):
        signal = np.ones((RATE * 2, 2), dtype=np.float32)
        self.render([signal * .03, signal * .25, np.array([])], music=False)
        clean = self.audio('clean.wav')
        self.assertEqual(len(clean), 6 * RATE)
        np.testing.assert_array_equal(clean, self.audio('film.wav'))
        np.testing.assert_allclose(clean[RATE], clean[RATE * 3], atol=1)
        self.assertTrue(4000 < clean[RATE, 0] < 4300)
        np.testing.assert_array_equal(clean[[0, RATE * 2 - 1, RATE * 2]], 0)
        np.testing.assert_array_equal(clean[RATE * 4:], 0)
        self.assertEqual((self.folder / 'subs.srt').read_text(), '')

    def test_music_ducks_under_speech_and_only_the_film_has_music(self):
        voice = np.zeros((4 * RATE, 2), dtype=np.float32)
        voice[RATE:3 * RATE] = .10
        instrumental = post._music(np.zeros_like(voice))
        music = post._music(voice)
        np.testing.assert_array_equal(music[:RATE // 2], instrumental[:RATE // 2])
        np.testing.assert_allclose(music[2 * RATE:2 * RATE + 500], .54 * instrumental[2 * RATE:2 * RATE + 500], atol=1e-7)
        np.testing.assert_array_equal(music[-1], 0)
        self.render([np.array([]), np.array([])])
        np.testing.assert_array_equal(self.audio('clean.wav'), 0)
        np.testing.assert_array_equal(self.audio('film.wav'), (np.clip(instrumental, -.96, .96) * 32767).astype('<i2'))

    def test_uses_speech_pauses_for_phrases_and_preserves_speaker_and_scene_boundaries(self):
        voice = np.full((RATE * 4, 2), .11, dtype=np.float32)
        for t in [1, 2, 3]:
            voice[round((t + .06) * RATE):round((t + .13) * RATE)] = 0
        self.render([voice[:RATE * 2], voice[RATE * 2:]], music=False,
                    scenes=[dict(duration=2, lines=[dict(text='你好！', start=0)]),
                            dict(duration=2, lines=[dict(text='等等！', start=0), dict(text='好。', start=1)])],
                    cues=[dict(start=i, end=i + 1, text=word) for i, word in enumerate(['你', '好！', '等等！', '好。'])])
        srt = (self.folder / 'subs.srt').read_text()
        self.assertRegex(srt, r'00:00:01,0[6-9]0')
        self.assertEqual(srt.count('00:00:02,000'), 2)
        self.assertEqual(srt.count('00:00:03,000'), 2)
        rows = [line.split(' --> ') for line in srt.splitlines() if ' --> ' in line]
        self.assertEqual([r[0] for r in rows[1:]], [r[1] for r in rows[:-1]])

    def test_keywords_and_prices_keep_verbatim_srt_and_safe_multiline_ass(self):
        words = ['今日头条，\n只要1元购！', r'39块9！{\pos(1,2)}']
        self.render([np.array([])], music=False, keywords=['今日头条', '1元购'],
                    font='Noto Sans CJK SC\n,Override',
                    cues=[dict(start=i, end=i + 1, text=word) for i, word in enumerate(words)])
        srt = (self.folder / 'subs.srt').read_text()
        for word in words:
            self.assertIn(word, srt)
        ass = (self.folder / 'captions.ass').read_text()
        self.assertIn('PlayResX: 1080\nPlayResY: 1920', ass)
        self.assertIn(r'{\1c&H42DDFF&}今日头条{\r}，\N只要1元购！', ass)
        self.assertIn(r'{\1c&H42DDFF&}39块9{\r}', ass)
        self.assertNotIn(r'\pos', ass)
        self.assertNotIn('\n,Override', ass)
        self.assertEqual(ass.count('Dialogue:'), 2)

    def test_rejects_unbounded_or_invalid_timelines_before_pcm_allocation(self):
        for duration in [0, -10, 121, float('nan')]:
            with self.subTest(duration=duration), self.assertRaisesRegex(ValueError, 'duration'):
                self.render([np.array([])], scenes=[dict(duration=duration)])


if __name__ == '__main__':
    unittest.main()
