"""Check offline part routing and output publication without loading ML weights."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'skills/openmotion-game/scripts'))
import local_3d_patch as patcher


class PartCommandTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.base = self.root / 'body.glb'
        self.base.touch()
        self.fit = self.root / 'placement.json'
        self.fit.write_text('{"landmarks": {}, "collar": {}}')
        self.output = self.root / 'joined.glb'
        self.base_args = [str(self.base), str(self.output), '--placement', str(self.fit)]

    def invoke(self, *args):
        with patch.object(patcher, 'resolve_blender', return_value='blender'), \
                redirect_stdout(StringIO()), redirect_stderr(StringIO()):
            return patcher.main([*self.base_args, *map(str, args)])

    def test_preflight_runs_before_generation_and_all_four_views_reach_engine(self):
        views = {name: self.root / f'{name}.png' for name in ('front', 'back', 'left', 'right')}
        for path in views.values():
            path.touch()
        options = [v for name, path in views.items() for v in ('--' + name, path)]
        runtime = {'hunyuan': {'ready': True, 'backend': 'mps', 'memory_gib': 48},
                   'triposr': {'ready': False, 'reason': 'Not installed'}}
        calls = []

        def generate(plan, runtimes, front, output, sides, calibrated, calibration):
            self.assertEqual(plan['shape_views'], list(views))
            self.assertEqual({'front': front, **sides}, views)
            output.write_bytes(b'part')
            calls.append('generate')

        def blend(command, check):
            self.assertTrue(check)
            if '--preflight' in command:
                calls.append('preflight')
            else:
                donor = Path(command[command.index('--patch') + 1])
                self.assertEqual(donor.read_bytes(), b'part')
                Path(command[command.index('--output') + 1]).write_bytes(b'joined')
                calls.append('join')

        with patch.object(patcher, 'inspect_runtimes', return_value=runtime), \
                patch.object(patcher, 'execute', side_effect=generate), \
                patch.object(patcher.subprocess, 'run', side_effect=blend):
            self.assertEqual(self.invoke(*options, '--plan'), 0)
            self.assertFalse(self.output.exists())
            self.assertEqual(self.invoke(*options), 0)
            self.assertEqual(calls, ['preflight', 'generate', 'join'])
            self.assertEqual(self.output.read_bytes(), b'joined')
            with self.assertRaises(SystemExit):
                self.invoke(*options)
            self.assertEqual(calls, ['preflight', 'generate', 'join'])

    def test_failed_donor_join_preserves_existing_inputs_and_skips_device_probe(self):
        donor = self.root / 'donor.glb'
        donor.write_bytes(b'donor')
        with patch.object(patcher, 'inspect_runtimes') as probe, \
                patch.object(patcher.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'blender')):
            with self.assertRaises(SystemExit):
                self.invoke('--donor', donor)
            probe.assert_not_called()
        self.assertFalse(self.output.exists())
        self.assertEqual(donor.read_bytes(), b'donor')
        self.assertEqual(set(self.root.iterdir()), {donor, self.base, self.fit})

    def test_region_preview_accepts_collar_before_donor_landmarks_exist(self):
        self.fit.write_text('{"collar": {}}')
        with patch.object(patcher, 'inspect_runtimes') as probe, patch.object(patcher.subprocess, 'run') as render:
            self.assertEqual(self.invoke('--preview-region'), 0)
            probe.assert_not_called()
            argv = render.call_args.args[0]
            self.assertIn('--preview-region', argv)
            self.assertEqual(Path(argv[argv.index('--output') + 1]), self.output.resolve())
            self.assertNotIn('--patch', argv)


if __name__ == '__main__':
    unittest.main()
