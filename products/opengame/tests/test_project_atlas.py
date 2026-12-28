"""Exercise calibrated projection on a thin overlapping plate and a cutout edge."""
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
import unittest

WORKER = Path(__file__).resolve().parents[1] / "skills/openmotion-game/scripts/forge_workers/project_atlas.py"


def project_fixture(directory):
    import bpy
    import numpy as np

    sys.path.insert(0, str(WORKER.parent))
    from overlay_glb import read_overlay_source

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bpy.data.meshes.new("Two plates")
    points = [(x, y, z) for y, extent, low, high in ((0, 0.5, 0, 1), (0.002, 0.2, 0.25, 0.75))
              for x, z in ((-extent, low), (-extent, high), (extent, high), (extent, low))]
    mesh.from_pydata(points, [], [(0, 1, 2, 3), (4, 5, 6, 7)])
    uv = mesh.uv_layers.new(name="Atlas")
    for polygon, left in zip(mesh.polygons, (0.05, 0.55)):
        for index, corner in zip(polygon.loop_indices, ((0, 0), (0, 1), (1, 1), (1, 0))):
            uv.data[index].uv = (left + 0.4 * corner[0], 0.05 + 0.9 * corner[1])
    obj = bpy.data.objects.new("Armor", mesh)
    bpy.context.collection.objects.link(obj)

    atlas_size = 256
    original = bpy.data.images.new("Blue native atlas", atlas_size, atlas_size)
    original.pixels[:] = [0, 0, 1, 1] * (atlas_size ** 2)
    original.pack()
    material = bpy.data.materials.new("Armor finish")
    material.use_nodes = True
    texture = material.node_tree.nodes.new("ShaderNodeTexImage")
    texture.image = original
    material.node_tree.links.new(texture.outputs["Color"],
                                 material.node_tree.nodes.get("Principled BSDF").inputs["Base Color"])
    mesh.materials.append(material)
    base = directory / "plates.glb"
    bpy.ops.export_scene.gltf(filepath=str(base), export_format="GLB")
    view_size = 64
    for transparent in (True, False):
        guide = directory / f"guide-{transparent}.png"
        view = bpy.data.images.new("Calibrated cutout", view_size, view_size, alpha=True)
        pixels = np.ones((view_size, view_size, 4), dtype=np.float32)
        if transparent:
            pixels[:, :, 3] = 0
        pixels[:, 10:44] = [1, 0, 0, 1]
        view.pixels[:] = pixels.ravel()
        view.filepath_raw = str(guide)
        view.file_format = "PNG"
        view.save()

        output = directory / f"projected-{transparent}.glb"
        sys.argv = [str(WORKER), "--", str(base), str(output), "--front", str(guide), "--ortho-scale", "1"]
        runpy.run_path(str(WORKER), run_name="__main__")
        path = directory / f"atlas-{transparent}.png"
        path.write_bytes(read_overlay_source(output).image)
        image = bpy.data.images.load(str(path))
        colors = np.array(image.pixels[:]).reshape(atlas_size, atlas_size, 4)[:, :, :3]
        # Both plates project to the same guide pixel. Only the nearer plate may turn red.
        np.testing.assert_allclose(colors[128, 192], [1, 0, 0], atol=0.01)
        np.testing.assert_allclose(colors[128, 64], [0, 0, 1], atol=0.01)
        np.testing.assert_allclose(colors[210, 64], [1, 0, 0], atol=0.01)
        np.testing.assert_allclose(colors[210, 108], [0, 0, 1], atol=0.01)
        # Crossing the guide edge on an exposed surface fades to native blue, without white bleed.
        transition = colors[210, 96:104]
        mixed = transition[(transition[:, 0] > 0.1) & (transition[:, 2] > 0.1)]
        assert len(mixed), transition
        assert np.max(mixed[:, 1]) < 0.01, mixed


class ProjectionTests(unittest.TestCase):
    def test_atlas_publication_preserves_an_existing_glb(self):
        sys.path.insert(0, str(WORKER.parent))
        try:
            from overlay_glb import OverlaySource, write_overlay
        finally:
            sys.path.pop(0)
        source = OverlaySource({'buffers': [{}], 'bufferViews': [], 'textures': [{}], 'images': []},
                               b'base', {'index': 0}, b'')
        with tempfile.TemporaryDirectory() as directory:
            existing = Path(directory) / 'asset.glb'
            existing.write_bytes(b'original')
            with self.assertRaises(FileExistsError):
                write_overlay(existing, source, b'pixels')
            self.assertEqual(existing.read_bytes(), b'original')
            self.assertEqual(list(existing.parent.iterdir()), [existing])

    def test_thin_occluder_and_guide_edge(self):
        configured = Path.home() / ".config/local-3d-asset-forge/blender-bin"
        blender = os.environ.get("BLENDER_BIN") or shutil.which("blender")
        if not blender and configured.is_file():
            blender = configured.read_text().strip()
        if not blender:
            self.skipTest("Blender is required for the GLB fixture")
        with tempfile.TemporaryDirectory() as directory:
            result = subprocess.run(
                [blender, "-b", "--factory-startup", "--python-exit-code", "1", "-P", __file__, "--", directory],
                capture_output=True, text=True, timeout=90)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    if "--" in sys.argv:
        project_fixture(Path(sys.argv[-1]))
    else:
        unittest.main()
