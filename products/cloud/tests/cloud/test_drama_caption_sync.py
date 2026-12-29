"""Offline tests for source-audio timing. Run with python3 -I -B."""
import importlib.util
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest

import numpy as np

SERVICE = Path(__file__).resolve().parents[2] / 'src/services'
SPEC = importlib.util.spec_from_file_location('adapter', SERVICE / 'commerce-dialogue/finish_adapter.py')
adapter = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(adapter)
RATE = adapter.template.RATE


def recording(duration, *regions, noise=.001):
    t = np.arange(round(RATE * duration)) / RATE
    mono = np.random.default_rng(1).normal(0, noise, len(t))
    for start, stop, loudness in regions:
        mono += ((t >= start) & (t < stop)) * loudness * np.sin(2 * np.pi * 540 * t)
    return np.stack([mono, -mono], axis=1).astype(np.float32)


class CaptionSyncTests(unittest.TestCase):
    def test_gaps_and_foley_do_not_belong_to_adjacent_speakers(self):
        voice = recording(6, (.46, 2.04, .2), (2.72, 2.78, .3), (3.2, 3.4, .02), (4.12, 5.64, .16))
        saved = voice.copy()
        cues = [(8.08, 11, '看看花瓣'), (11, 14, '这么柔软')]
        left, right = adapter.align_scene(cues, voice, 8)
        np.testing.assert_array_equal(voice, saved)
        self.assertAlmostEqual(left[0], 8.46, delta=.11)
        self.assertAlmostEqual(left[1], 10.04, delta=.16)
        self.assertAlmostEqual(right[0], 12.12, delta=.11)
        self.assertAlmostEqual(right[1], 13.64, delta=.16)
        self.assertEqual([left[2], right[2]], [c[2] for c in cues])

    def test_varying_rates_and_nonzero_offsets_remain_within_each_scene(self):
        for rate in (.7, 1, 1.35):
            with self.subTest(rate=rate):
                regions = [(.1, .96), (1.32, 2.55), (2.9, 3.9)]
                voice = recording(5 * rate, *((a * rate, b * rate, .17) for a, b in regions))
                phrases = ['First test', 'Open this box', 'It fits']
                cues = [(7.08 + i * 1.55 * rate, 7.08 + (i+1) * 1.55 * rate, text)
                        for i, text in enumerate(phrases)]
                actual = adapter.align_scene(cues, voice, 7)
                self.assertEqual([row[2] for row in actual], phrases)
                previous = 7
                for (start, end, _), (a, b) in zip(actual, regions):
                    self.assertTrue(previous <= start < end <= 7 + 5 * rate)
                    self.assertAlmostEqual(start, 7 + rate * a, delta=.11)
                    self.assertAlmostEqual(end, 7 + rate * b, delta=.16)
                    previous = end

    def test_fallback_on_silence_bed_noise_sparse_effects_and_impossible_displacement(self):
        cues = [(.08, 1, 'Hello'), (1, 5, 'there')]
        for pcm in (recording(5, noise=0), recording(5, noise=.05),
                    recording(5, (1.5, 1.6, .3)), recording(5, (3, 5, .16))):
            self.assertEqual(adapter.align_scene(cues, pcm, 0), cues)
            self.assertEqual(adapter.align_scene([], pcm, 0), [])

    def test_promotional_terms_are_literal_and_survive_a_caption_break(self):
        for text, terms in [
            ('今天我们给大家送一元购福利活动，先来看看吧。', ['一元购']),
            ('超级幸运儿还能1分钱不花，免费送到家。', ['1分钱不花']),
            ('每一位顾客都能免费试用A+B套装，限时优惠。', ['A+B', '[', '(.*)']),
            ('来甲乙丙丁戊己庚辛壬癸子丑再看一眼', ['甲乙丙丁戊己庚辛壬癸子丑']),
            ('Grab two new Sun Cafe mugs today for $19.99 with your order.', ['Sun Cafe']),
            ('Trouvez votre Lune + Ciel ici dès 29,95€.', ['Lune + Ciel']),
            ('أهلاً وسهلاً بكم في متجر الورد الجديد', ['متجر الورد']),
        ]:
            with self.subTest(text=text):
                rows = adapter.template._chunks(text, terms)
                self.assertTrue(any(terms[0] in row for row in rows))
                self.assertTrue(all(row[0] not in adapter.template.PUNCT for row in rows))
                self.assertTrue(all(adapter.template._units(row) <= 12.3 for row in rows))
                self.assertEqual(re.sub(r'\W', '', ''.join(rows)), re.sub(r'\W', '', text))

    def test_amounts_and_complex_characters_survive_without_director_terms(self):
        for token in ('￥1,299.90元', '39块9', '29,95€', '25%', '👩🏽‍💻', 'e\u0301'):
            for pad in range(6, 13):
                with self.subTest(token=token, pad=pad):
                    text = '哈' * pad + token + '再多写几个字'
                    rows = adapter.template._chunks(text)
                    self.assertEqual(''.join(rows), text)
                    self.assertTrue(any(token in row for row in rows))

    def test_overwide_terms_can_wrap_without_losing_text(self):
        name = '长名字' * 12
        rows = adapter.template._chunks(name, [name])
        self.assertEqual(''.join(rows), name)
        self.assertTrue(all(adapter.template._units(row) <= 12.3 for row in rows))

    def test_worker_passes_keywords_without_changing_line_windows_or_samples(self):
        name = '五彩玻璃旋转台灯'
        text = '我们今天新发售的' + name + '特别适合你'
        scene = {'lines': [{'start': .25, 'text': text}, {'start': 4, 'text': '好呀'}]}
        with TemporaryDirectory() as folder:
            def render(terms):
                cues = []
                samples = adapter._studio_audio(Path(folder), 1, scene, None, 5, False, 8,
                                                cues, lambda _: None, terms)
                self.assertEqual(cues[0][0], 8.25)
                self.assertEqual(cues[-2][1], 12)
                self.assertEqual(cues[-1], (12, 13, '好呀'))
                self.assertEqual(''.join(row[2] for row in cues[:-1]), text)
                return samples, [row[2] for row in cues]

            baseline, _ = render([])
            samples, phrases = render([name])
            np.testing.assert_array_equal(samples, baseline)
            self.assertTrue(any(name in phrase for phrase in phrases))

    def test_only_the_current_plan_supplies_literal_highlights(self):
        text = '山药片和A+B礼盒'
        with TemporaryDirectory() as folder:
            def render(plan):
                path = Path(folder)
                adapter.template._captions(path, [(0.08, 2, text)], plan)
                self.assertIn(text, (path / 'subs.srt').read_text(encoding='utf8'))
                return (path / 'captions.ass').read_text(encoding='utf8')

            marker = r'{\1c&H42DDFF&}'
            self.assertNotIn(marker, render({}))
            self.assertIn(marker + 'A+B礼盒' + r'{\r}', render({'keywords': ['A+B', 'A+B礼盒', '(.*)']}))
            self.assertIn(marker + '山药片' + r'{\r}', render({'keywords': ['山药片']}))


if __name__ == '__main__':
    unittest.main()
