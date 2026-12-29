"""Check the calibrated camera frame and the color and geometry panels of the turntable."""
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / 'skills/openmotion-game/scripts'
WORKERS = SCRIPTS / 'forge_workers'


def render_fixture(directory):
    import bpy
    import numpy as np

    sys.path.insert(0, str(WORKERS))
    from inspection_png import read_pixels

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.mesh.primitive_cube_add(size=1)
    cube = bpy.context.object
    cube.dimensions = (2, 0.6, 1)
    material = bpy.data.materials.new('Red pigment')
    material.use_nodes = True
    material.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = (1, 0, 0, 1)
    cube.data.materials.append(material)
    source = directory / 'block.glb'
    bpy.ops.export_scene.gltf(filepath=str(source), export_format='GLB')

    sys.argv = ['blender', '--', str(source), str(directory), '--views', 'front,right',
                '--size', '32', '--yaw', '90', '--ortho-scale', '2.8']
    runpy.run_path(str(WORKERS / 'render_ortho_guides.py'), run_name='__main__')
    metadata = json.loads((directory / 'block_camera_meta.json').read_text())
    assert metadata['yaw'] == 90 and metadata['ortho_scale'] == 2.8
    widths = {}
    for name, paths in metadata['views'].items():
        mask = read_pixels(paths['mask'])[:, :, :3]
        clay = read_pixels(paths['clay'])[:, :, :3]
        assert np.all(mask[0] == 1) and np.all(mask[16, 16] == 0)
        assert np.all(clay[0] == 1) and np.all(clay[16, 16] < 0.95)
        widths[name] = np.count_nonzero(mask[16, :, 0] < 0.5)
    assert widths['right'] > 2 * widths['front'], widths

    output = directory / 'sheet.png'
    sys.argv = ['blender', '--', str(source), str(output), '--mode', 'both', '--res', '32']
    runpy.run_path(str(WORKERS / 'preview_8view.py'), run_name='__main__')
    combined = read_pixels(output)
    textured = read_pixels(directory / 'sheet_textured.png')
    clay = read_pixels(directory / 'sheet_clay.png')
    assert combined.shape == (128, 128, 4)
    np.testing.assert_array_equal(combined, np.concatenate((clay, textured)))
    # Each camera sees the red factor, including when there is no base-color image.
    for y in (16, 48):
        for x in (16, 48, 80, 112):
            np.testing.assert_allclose(textured[y, x, :3], (1, 0, 0), atol=0.04)
            assert np.ptp(clay[y, x, :3]) < 0.12


class InspectionTests(unittest.TestCase):
    def test_calibrated_guide_and_turntable_pixels(self):
        sys.path.insert(0, str(SCRIPTS))
        from forge_generate import resolve_blender
        blender = resolve_blender()
        if not blender:
            self.skipTest('Blender is required to render the test asset.')
        with tempfile.TemporaryDirectory() as directory:
            result = subprocess.run(
                [blender, '--background', '--factory-startup', '--python-exit-code', '1',
                 '--python', __file__, '--', directory], capture_output=True, text=True, timeout=120)
            self.assertEqual(result.returncode, 0, result.stdout[-1500:] + result.stderr[-1500:])


if __name__ == '__main__':
    if '--' in sys.argv:
        render_fixture(Path(sys.argv[-1]))
    else:
        unittest.main()
