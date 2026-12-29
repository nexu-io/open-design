"""Inspect installed forge runtimes in their own interpreters, without loading model weights."""

import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys


def device_info():
    import torch

    if torch.cuda.is_available():
        index = torch.cuda.current_device()
        free, total = torch.cuda.mem_get_info(index)
        return {"backend": "cuda", "memory_gib": total / 2**30, "free_gib": free / 2**30}

    backend = "mps" if torch.backends.mps.is_available() else "cpu"
    try:
        ram = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except (AttributeError, OSError, ValueError):
        # psutil is available in some Windows PyTorch environments.
        try:
            import psutil
            ram = psutil.virtual_memory().total
        except ImportError:
            ram = 0
    return {"backend": backend, "memory_gib": ram / 2**30 if ram > 0 else None}


def probe(python, *args):
    env = dict(os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", PYTHONDONTWRITEBYTECODE="1")
    result = subprocess.run(
        [str(python), str(Path(__file__).resolve()), *args], env=env,
        capture_output=True, text=True, timeout=60, check=True,
    )
    return json.loads(result.stdout.strip().splitlines()[-1])


def require_file(path):
    if not path.is_file() or path.stat().st_size == 0:
        raise ValueError(f"Missing local file: {path}")


def require_weights(path):
    require_file(path)
    with path.open("rb") as file:
        if file.read(64).startswith(b"version https://git-lfs.github.com/spec/"):
            raise ValueError(f"Found a Git LFS pointer in place of model weights: {path}")


def hunyuan(config_home):
    config = config_home / "local-3d-asset-forge" / "hunyuan.json"
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise ValueError("The installed Hunyuan Paint adapter requires Apple Silicon and MLX.")
    data = json.loads(config.read_text(encoding="utf-8"))
    paths = {key: Path(data[key]) for key in (
        "shape_source", "shape_config", "shape_weights", "shape_python", "paint_root", "paint_weights", "paint_python",
    )}
    require_file(paths["shape_source"] / "hy3dgen/shapegen/pipelines.py")
    require_file(paths["paint_root"] / "hy3dpaint_mlx/mesh_render.py")
    require_file(paths["shape_config"])
    require_weights(paths["shape_weights"])
    if data.get("adaptive_source"):
        require_file(Path(data["adaptive_source"]) / "src/abstract3d/backends/hunyuan3d_runtime.py")
    for component in ("unet", "vae"):
        require_file(paths["paint_weights"] / component / "config.json")
        require_weights(paths["paint_weights"] / component / "diffusion_pytorch_model.safetensors")
    hardware = probe(paths["shape_python"], "shape", str(paths["shape_source"]))
    if hardware["backend"] != "mps":
        raise ValueError("The configured Hunyuan shape runtime does not expose MPS.")
    probe(paths["paint_python"], "paint", str(paths["paint_root"]))
    return dict(hardware, config=str(config))


def triposr(config_home):
    default_root = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "local-image-to-glb"
    root = Path(os.environ.get("TRIPOSR_ROOT") or default_root).expanduser()
    if not os.environ.get("TRIPOSR_ROOT"):
        for name in ("local-3d-asset-forge", "local-image-to-glb"):
            settings = config_home / name / "runtime-root"
            if settings.is_file():
                location = settings.read_text(encoding="utf-8").strip()
                if location:
                    root = Path(location).expanduser()
                    break
    explicit_runner = os.environ.get("TRIPOSR_RUNNER")
    candidates = [Path(explicit_runner).expanduser()] if explicit_runner else [
        Path.home() / directory / "local-image-to-glb/scripts/run.sh"
        for directory in (".agents/skills", ".codex/skills", ".gemini/config/skills")
    ]
    runner = next((path for path in candidates if path.is_file()), None) if shutil.which("sh") else None
    if explicit_runner and runner is None:
        raise ValueError("TRIPOSR_RUNNER must name a local script and requires sh.")
    source = Path(os.environ.get("TRIPOSR_SOURCE") or root / "triposr").expanduser()
    weights = Path(os.environ.get("TRIPOSR_WEIGHTS") or root / "weights/triposr").expanduser()
    require_file(source / "tsr/system.py")
    require_file(weights / "config.yaml")
    require_weights(weights / "model.ckpt")
    venv_python = ".venv/Scripts/python.exe" if os.name == "nt" else ".venv/bin/python"
    python = Path(os.environ.get("TRIPOSR_PYTHON") or root / venv_python).expanduser().absolute()
    hardware = probe(python, "tripo", str(weights / "config.yaml"), str(source))
    return dict(hardware, runner=str(runner.resolve()) if runner else None, root=str(root.resolve()),
                python=str(python), source=str(source.resolve()), weights=str(weights.resolve()))


def inspect_runtimes():
    config_home = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    runtimes = {}
    for name, inspect in (("hunyuan", hunyuan), ("triposr", triposr)):
        try:
            runtimes[name] = dict(inspect(config_home), ready=True, reason="Configured runtime and weights are available.")
        except (KeyError, TypeError, ValueError, OSError, IndexError, subprocess.SubprocessError) as exc:
            if isinstance(exc, subprocess.CalledProcessError):
                lines = (exc.stderr or "").strip().splitlines()
                reason = lines[-1] if lines else f"Device probe exited with status {exc.returncode}."
            else:
                reason = str(exc)
            runtimes[name] = dict(ready=False, backend="unknown", memory_gib=None, reason=reason)
    return runtimes


if __name__ == "__main__":
    # This branch executes inside the selected worker environment.
    mode = sys.argv[1]
    if mode == "paint":
        sys.path.insert(0, sys.argv[2])
        import mlx.core as mx
        import fast_simplification
        import xatlas
        from hy3dpaint_mlx.mesh_render import MeshRender
        if not mx.metal.is_available():
            raise RuntimeError("MLX Metal is unavailable in the configured Paint interpreter.")
        print("true")
    else:
        if mode == "shape":
            sys.path.insert(0, sys.argv[2])
            from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline
        elif mode == "tripo":
            from forge_workers.triposr import load_system
            load_system(sys.argv[3])
            from huggingface_hub import hf_hub_download
            from omegaconf import OmegaConf
            config = OmegaConf.load(sys.argv[2])
            if config.get("image_tokenizer_cls") == "tsr.models.tokenizers.image.DINOSingleImageTokenizer":
                # The checkpoint embeds DINO weights, but the upstream tokenizer opens its config separately.
                repo = config.image_tokenizer.get("pretrained_model_name_or_path", "facebook/dino-vitb16")
                hf_hub_download(repo_id=repo, filename="config.json", local_files_only=True)
        else:
            raise SystemExit("Unknown runtime probe.")
        print(json.dumps(device_info()))
