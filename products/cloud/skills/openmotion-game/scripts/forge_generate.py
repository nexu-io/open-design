"""Execute an offline generation plan and publish the finished GLB."""

import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile


WORKERS = Path(__file__).resolve().parent / "forge_workers"


def resolve_blender():
    # Match the executable search order used by the optional forge.sh worker.
    candidates = [os.environ.get("BLENDER_BIN")]
    home = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    try:
        candidates.extend((home / "local-3d-asset-forge/blender-bin").read_text().splitlines()[:1])
    except OSError:
        pass
    candidates += [shutil.which("blender"), "/Applications/Blender.app/Contents/MacOS/Blender"]
    return next((str(Path(path).resolve()) for path in candidates
                 if path and Path(path).is_file() and os.access(path, os.X_OK)), None)


def resolve_forge_runner():
    """Find the optional installed Blender texture-fusion workflow."""
    if not shutil.which("sh"):
        return None
    configured = os.environ.get("LOCAL_3D_FORGE_RUNNER")
    candidates = [Path(configured).expanduser()] if configured else [
        Path.home() / folder / "skills/local-3d-asset-forge/scripts/forge.sh"
        for folder in (".agents", ".codex", ".gemini/config")
    ]
    return next((str(path.resolve()) for path in candidates if path.is_file()), None)


def _view_args(views):
    return [arg for name, path in views.items() for arg in ("--" + name, str(path))]


def _hunyuan(plan, runtime, front, views, work, env):
    config = json.loads(Path(runtime["config"]).read_text(encoding="utf-8"))
    refs = ["--front", str(front), *_view_args(views)]
    mesh = work / "shape.glb"
    painted = work / "painted.glb"
    shape = [config["shape_python"], str(WORKERS / "hunyuan_shape.py"), *refs,
             "--output", str(mesh), "--source", config["shape_source"],
             "--weights", config["shape_weights"], "--config", config["shape_config"]]
    if config.get("adaptive_source"):
        shape.extend(["--adaptive-source", config["adaptive_source"]])
    if plan.get("resolution"):
        shape.extend(["--resolution", str(plan["resolution"])])
    subprocess.run(shape, env=env, check=True)
    subprocess.run([config["paint_python"], str(WORKERS / "hunyuan_paint.py"), str(mesh), str(painted),
                    *refs, "--runtime", config["paint_root"], "--weights", config["paint_weights"],
                    "--tris", str(plan["triangles"]), "--tex", str(plan["texture_size"])],
                   env=env, check=True)
    return painted


def _validate_glb(path):
    with path.open("rb") as stream:
        header = stream.read(20)
        if len(header) != 20:
            raise ValueError("Generation produced a truncated GLB")
        magic, version, size, json_size, kind = struct.unpack("<4sIII4s", header)
        if (magic, version, size, kind) != (b"glTF", 2, path.stat().st_size, b"JSON") or json_size > size - 28:
            raise ValueError("Generation did not produce an embedded GLB 2.0")
        document = json.loads(stream.read(json_size))
        chunk = stream.read(8)
        if not document.get("meshes") or len(chunk) != 8:
            raise ValueError("Generation produced a GLB without embedded geometry")
        data_size, kind = struct.unpack("<I4s", chunk)
        if kind != b"BIN\0" or data_size == 0 or stream.tell() + data_size != size:
            raise ValueError("Generation produced an invalid GLB binary chunk")


def execute(plan, runtimes, front, output, views, calibrated_views, calibration):
    """Keep intermediate meshes and previews private until all requested steps succeed."""
    if output.suffix.lower() != ".glb" or os.path.lexists(output):
        raise ValueError("Choose an unused .glb output filename")
    runner = resolve_forge_runner() if calibrated_views else None
    blender = resolve_blender() if calibrated_views else None
    if calibrated_views and not blender:
        raise ValueError("Calibrated fusion requires Blender. Set BLENDER_BIN or install Blender.")
    env = {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1",
           "PYTHONDONTWRITEBYTECODE": "1"}
    engine = plan["engine"]
    runtime = runtimes[engine]
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".forge-", dir=output.parent) as directory:
        work = Path(directory)
        if engine == "hunyuan":
            product = _hunyuan(plan, runtime, front, views, work, env)
        elif engine == "triposr":
            product = work / "triposr.glb"
            if runtime.get("runner") and (not calibrated_views or runner):
                env["TRIPOSR_ROOT"] = str(runtime["root"])
                for key in ("source", "weights", "python"):
                    if runtime.get(key):
                        env["TRIPOSR_" + key.upper()] = str(runtime[key])
                command = ["sh", runtime["runner"], str(front), str(product)]
            else:
                command = [runtime["python"], str(WORKERS / "triposr.py"), str(front), str(product),
                           "--source", runtime["source"], "--weights", runtime["weights"],
                           "--tex", str(plan["texture_size"]), "--tris", str(plan["triangles"])]
            subprocess.run([*command, "--resolution", str(plan["resolution"])], env=env, check=True)
        else:
            raise ValueError(f"Unsupported engine: {engine}")
        if calibrated_views:
            if engine == "triposr" and runner and runtime.get("runner"):
                # Raw TripoSR splits front and fallback colors across UV materials.
                # Bake them into one PNG atlas before replacing its base color.
                unified = work / "single-atlas.glb"
                subprocess.run(["sh", runner, "optimize", str(product), str(unified),
                                "--image-format", "AUTO", "--no-draco", "--clean-islands", "0",
                                "--flat-source", "--tris", str(plan["triangles"]),
                                "--tex", str(plan["texture_size"])], env=env, check=True)
                product = unified
            fused = work / "fused.glb"
            subprocess.run([blender, "-b", "--factory-startup", "--python-exit-code", "1",
                            "--python", str(WORKERS / "project_atlas.py"), "--", str(product), str(fused),
                            *_view_args(calibrated_views), "--yaw", str(calibration["yaw"]),
                            "--ortho-scale", str(calibration["ortho_scale"]),
                            "--center-z", str(calibration["center_z"])], env=env, check=True)
            product = fused
        _validate_glb(product)
        # Hard linking from the same filesystem atomically refuses concurrent overwrites.
        os.link(product, output)
