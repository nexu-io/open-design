"""Exercise the local generator without ML dependencies, weights, or network access."""

from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'skills/openmotion-game/scripts'
sys.path.insert(0, str(SCRIPTS))
import forge_device
import local_3d_generate as generator


def runtime(backend, gib, ready=True, **options):
    return dict(backend=backend, memory_gib=gib, ready=ready,
                reason='Configured' if ready else 'Missing weights', **options)


def triangle_glb():
    vertices = struct.pack('<9f', 0, 0, 0, 1, 0, 0, 0, 1, 0)
    document = {
        'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0}],
        'meshes': [{'primitives': [{'attributes': {'POSITION': 0}}]}],
        'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 3, 'type': 'VEC3',
                       'min': [0, 0, 0], 'max': [1, 1, 0]}],
        'bufferViews': [{'buffer': 0, 'byteLength': len(vertices)}],
        'buffers': [{'byteLength': len(vertices)}],
    }
    chunk = json.dumps(document).encode()
    chunk += b' ' * (-len(chunk) % 4)
    header = struct.pack('<4sIII4s', b'glTF', 2, 28 + len(chunk) + len(vertices), len(chunk), b'JSON')
    return header + chunk + struct.pack('<I4s', len(vertices), b'BIN\0') + vertices


class ProbeTests(unittest.TestCase):
    def test_selected_cuda_device_supplies_available_memory(self):
        torch = Mock()
        torch.cuda.is_available.return_value = True
        torch.cuda.current_device.return_value = 2
        torch.cuda.mem_get_info.return_value = (6 * 2**30, 24 * 2**30)
        with patch.dict(sys.modules, torch=torch):
            info = forge_device.device_info()
        torch.cuda.mem_get_info.assert_called_once_with(2)
        self.assertEqual((info['backend'], info['free_gib'], info['memory_gib']), ('cuda', 6, 24))

    def test_probe_runs_offline_in_the_chosen_interpreter(self):
        result = subprocess.CompletedProcess([], 0, stdout='{"backend": "cpu", "memory_gib": 16}\n')
        with patch('forge_device.subprocess.run', return_value=result) as run:
            self.assertEqual(forge_device.probe('runtime-python', 'tripo')['backend'], 'cpu')
        cmd = run.call_args.args[0]
        self.assertEqual((cmd[0], cmd[-1]), ('runtime-python', 'tripo'))
        self.assertEqual(run.call_args.kwargs['env']['TRANSFORMERS_OFFLINE'], '1')
        self.assertEqual(run.call_args.kwargs['env']['HF_HUB_OFFLINE'], '1')


class RouteTests(unittest.TestCase):
    def setUp(self):
        self.installed = dict(hunyuan=runtime('mps', 48), triposr=runtime('mps', 48))

    def test_multiview_uses_native_shape_inputs_and_fast_route_reports_unused_views(self):
        refs = {'back': 'back.png', 'left': 'left.png'}
        quality = generator.choose_plan(self.installed, views=refs)
        fast = generator.choose_plan(self.installed, views=refs, fast=True)
        self.assertEqual((quality['engine'], quality['shape_views']), ('hunyuan', ['front', 'back', 'left']))
        self.assertEqual((fast['engine'], fast['shape_views']), ('triposr', ['front']))
        self.assertCountEqual(fast['unused_shape_views'], refs)
        self.assertFalse(quality['fusion'])
        self.assertFalse(fast['fusion'])

    def test_mlx_model_and_quality_budget_follow_unified_memory(self):
        reduced = generator.choose_plan({**self.installed, 'hunyuan': runtime('mps', 32)})
        full = generator.choose_plan(self.installed)
        self.assertEqual(reduced['engine'], 'hunyuan')
        for field in ('resolution', 'triangles', 'texture_size'):
            self.assertLess(reduced[field], full[field], field)
        for backend, gib in [('mps', 24), ('mps', None), ('cpu', 64), ('cuda', 80)]:
            with self.subTest(backend=backend, gib=gib):
                devices = {**self.installed, 'hunyuan': runtime(backend, gib)}
                self.assertEqual(generator.choose_plan(devices)['engine'], 'triposr')
                with self.assertRaisesRegex(ValueError, 'hunyuan'):
                    generator.choose_plan(devices, engine='hunyuan')

    def test_fast_mode_falls_back_to_installed_model_and_explicit_request_is_honored(self):
        devices = {**self.installed, 'triposr': runtime('cpu', 16, ready=False)}
        self.assertEqual(generator.choose_plan(devices, fast=True)['engine'], 'hunyuan')
        with self.assertRaisesRegex(ValueError, 'Missing weights'):
            generator.choose_plan(devices, engine='triposr', fast=True)
        with self.assertRaisesRegex(ValueError, 'Missing weights'):
            generator.choose_plan({name: runtime('unknown', None, ready=False) for name in devices})

    def test_fast_budget_applies_to_the_selected_triposr_worker_on_a_large_gpu(self):
        for backend in ('mps', 'cuda'):
            with self.subTest(backend=backend):
                devices = {**self.installed, 'triposr': runtime(backend, 48)}
                guides = {'back': 'guide.png'}
                quality = generator.choose_plan(devices, engine='triposr', calibrated_views=guides)
                fast = generator.choose_plan(devices, fast=True, calibrated_views=guides)
                self.assertEqual(fast['engine'], 'triposr')
                self.assertEqual(fast['fusion_views'], ['back'])
                for field in ('resolution', 'triangles', 'texture_size'):
                    self.assertLess(fast[field], quality[field], field)
                devices['triposr']['runner'] = 'tripo.sh'
                native = generator.choose_plan(devices, fast=True)
                self.assertEqual(native['resolution'], fast['resolution'])
                self.assertIsNone(native['texture_size'])
                self.assertIsNone(native['triangles'])

    def test_cpu_and_constrained_cuda_select_lower_triposr_resolution(self):
        def plan(device):
            return generator.choose_plan({**self.installed, 'triposr': device}, engine='triposr')

        full = plan(runtime('cuda', 24, free_gib=18))
        for limited in [runtime('cpu', 64), runtime('cuda', 24, free_gib=6)]:
            self.assertLess(plan(limited)['resolution'], full['resolution'])
        with self.assertRaisesRegex(ValueError, 'CUDA'):
            plan(runtime('cuda', 24, free_gib=3))

    def test_cli_plan_never_writes_or_starts_inference(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            front = work / 'front.png'
            front.touch()
            output = work / 'new' / 'boss.glb'
            stream = StringIO()
            with patch.object(generator, 'inspect_runtimes', return_value=self.installed), \
                 patch.object(generator, 'execute') as execute, redirect_stdout(stream):
                self.assertEqual(generator.main([str(front), str(output), '--plan']), 0)
                execute.assert_not_called()
            self.assertEqual(json.loads(stream.getvalue())['engine'], 'hunyuan')
            self.assertFalse(output.parent.exists())

    def test_hunyuan_runs_configured_weights_with_selected_quality_and_raw_views(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            front, back = work / 'front.png', work / 'back.png'
            front.touch()
            back.touch()
            config = work / 'hunyuan.json'
            config.write_text(json.dumps({
                'shape_python': 'shape-python', 'shape_source': 'shape-source', 'shape_weights': 'shape-weights',
                'shape_config': 'shape-config', 'paint_python': 'paint-python', 'paint_root': 'paint-root',
                'paint_weights': 'paint-weights',
            }))
            devices = {**self.installed, 'hunyuan': runtime('mps', 32, config=str(config))}
            output = work / 'generated.glb'
            product = triangle_glb()
            commands = []

            def finish(command, **kwargs):
                commands.append(command)
                dest = command[command.index('--output') + 1] if command[0] == 'shape-python' else command[3]
                Path(dest).write_bytes(product)

            with patch.object(generator, 'inspect_runtimes', return_value=devices), \
                 patch('forge_generate.subprocess.run', side_effect=finish), redirect_stdout(StringIO()):
                self.assertIn(generator.main([str(front), str(output), '--back', str(back)]), (None, 0))
            shape, paint = commands
            self.assertEqual([shape[0], paint[0]], ['shape-python', 'paint-python'])
            for cmd, weights in [(shape, 'shape-weights'), (paint, 'paint-weights')]:
                self.assertEqual(cmd[cmd.index('--weights') + 1], weights)
                self.assertEqual(cmd[cmd.index('--back') + 1], str(back))
            plan = generator.choose_plan(devices)
            self.assertEqual(int(shape[shape.index('--resolution') + 1]), plan['resolution'])
            self.assertEqual(int(paint[paint.index('--tris') + 1]), plan['triangles'])
            self.assertEqual(int(paint[paint.index('--tex') + 1]), plan['texture_size'])
            self.assertEqual(output.read_bytes(), product)

    def test_triposr_runs_bundled_worker_without_a_shell_adapter(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            front = work / 'front.png'
            front.touch()
            output = work / 'native.glb'
            devices = {**self.installed, 'triposr': runtime('mps', 48, python='tripo-python',
                                                            source='source', weights='weights', runner=None)}
            product = triangle_glb()

            def finish(command, **kwargs):
                self.assertEqual(command[0], 'tripo-python')
                self.assertEqual(Path(command[1]).name, 'triposr.py')
                self.assertEqual(command[command.index('--weights') + 1], 'weights')
                self.assertEqual(command[command.index('--tex') + 1], '512')
                self.assertEqual(command[command.index('--tris') + 1], '20000')
                self.assertEqual(command[command.index('--resolution') + 1], '128')
                Path(command[3]).write_bytes(product)

            with patch.object(generator, 'inspect_runtimes', return_value=devices), \
                 patch('forge_generate.subprocess.run', side_effect=finish), redirect_stdout(StringIO()):
                self.assertIn(generator.main([str(front), str(output), '--fast']), (None, 0))
            self.assertEqual(output.read_bytes(), product)

    def test_calibrated_guide_is_fused_only_after_successful_generation(self):
        # Exercise both the real CLI and the adapter; only the ML/Blender processes are simulated.
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            front = work / 'front.png'
            rear = work / 'back.png'
            guide = work / 'calibrated-back.png'
            front.touch()
            rear.touch()
            guide.touch()
            output = work / 'boss.glb'
            runs = []
            product = triangle_glb()
            devices = {**self.installed, 'triposr': runtime('cpu', 16, root=directory, runner='tripo.sh')}

            def mock_process(command, *, env, check):
                self.assertTrue(check)
                self.assertEqual(env['HF_HUB_OFFLINE'], '1')
                runs.append(command)
                if '--python' in command:
                    self.assertEqual(Path(command[command.index('--python') + 1]).name, 'project_atlas.py')
                    destination = command[command.index('--') + 2]
                elif command[1] == 'tripo.sh':
                    destination = command[3]
                else:
                    self.assertEqual(command[2], 'optimize')
                    destination = command[4]
                Path(destination).write_bytes(product)
                if '--python' in command and fail_overlay:
                    raise subprocess.CalledProcessError(9, command)

            args = [str(front), str(output), '--engine', 'triposr', '--back', str(rear),
                    '--calibrated-back', str(guide), '--yaw', '180']
            with patch.object(generator, 'inspect_runtimes', return_value=devices), \
                 patch.dict('os.environ', LOCAL_3D_FORGE_RUNNER=str(front), BLENDER_BIN=sys.executable), \
                 patch('forge_generate.subprocess.run', side_effect=mock_process), \
                 redirect_stdout(StringIO()), redirect_stderr(StringIO()):
                fail_overlay = True
                try:
                    status = generator.main(args)
                except (SystemExit, subprocess.CalledProcessError) as error:
                    status = error.code if isinstance(error, SystemExit) else error.returncode
                self.assertTrue(status)
                self.assertFalse(output.exists())
                self.assertFalse(list(work.glob('.forge-*')))
                runs.clear()
                fail_overlay = False
                self.assertIn(generator.main(args), (None, 0))
            self.assertEqual(output.read_bytes(), product)
            self.assertEqual(runs[0][2], str(front))
            self.assertNotIn(str(rear), [arg for command in runs for arg in command])
            self.assertEqual(len(runs), 3)
            self.assertEqual(runs[1][2], 'optimize')
            self.assertEqual(Path(runs[-1][0]).resolve(), Path(sys.executable).resolve())
            self.assertEqual(runs[-1][runs[-1].index('--back') + 1], str(guide))
            self.assertEqual(float(runs[-1][runs[-1].index('--yaw') + 1]), 180)


if __name__ == '__main__':
    unittest.main()
