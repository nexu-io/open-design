# Generate a textured GLB from local weights

From the game Skill directory, run the same command with and without `--plan` to inspect the choice and generate a model. Supply a foreground image and a new output filename. The command probes configured Python interpreters and installed checkpoints offline.

```sh
python3 scripts/local_3d_generate.py front.png boss.glb --back back.png --plan
python3 scripts/local_3d_generate.py front.png boss.glb --back back.png
```

The default prefers Hunyuan3D-2mv and native Hunyuan3D-Paint when both runtimes are available on Apple Silicon with at least 32 GiB unified memory. At 32 to under 48 GiB it uses a 192-cell extraction grid, 20k triangle target and 512px atlas. At 48 GiB and above it uses 256, 40k and 1024px. These are workflow budgets. The bundled Paint worker uses MLX.

On other supported machines, or when Hunyuan is unavailable, the command selects installed TripoSR. Its default extraction grid is 128 cells on CPU and for smaller or unknown memory budgets, or 192 cells on a larger GPU. `--fast` prefers TripoSR and uses 128 cells even on a larger GPU. When this workflow bakes an atlas, the fast profile targets 20k triangles and 512px. An external runner returning its own mesh controls its final face count and texture. The CUDA probe checks free memory on the visible device and declines the route below 5.5 GiB. Use `--engine hunyuan` or `--engine triposr` to request a specific engine.

## Reference views and texture fusion

Use `--back`, `--left` and `--right` for additional shape references. Hunyuan uses the available views for geometry and Paint. TripoSR reconstructs from the front. The plan lists any extra shape references TripoSR will leave unused.

When texture guides have already been aligned to this mesh's normalized height and orthographic cameras, pass them as `--calibrated-front`, `--calibrated-back`, `--calibrated-left` or `--calibrated-right`. This enables texture fusion for the supplied directions. Pass the yaw, ortho scale and center height used for calibration. Inspect the silhouette and landmarks such as the shoulders and crest before projecting. For example, for a rear guide calibrated at yaw 180, ortho scale 1.18 and center height 0.5:

```sh
python3 scripts/local_3d_generate.py front.png boss-fused.glb --back back.png \
  --calibrated-back rear-aligned.png --yaw 180 --ortho-scale 1.18 --center-z 0.5
```

Check the result from an oblique angle at overlapping surfaces such as armor plates. The projector uses the first visible surface from each camera and reduces a guide's contribution near its cutout edge. Where all guides are hidden, the native atlas supplies the color. Use a transparent PNG to distinguish white foreground details from a white background.

## Calibrate and inspect an existing mesh

From the Skill directory, generate the orthographic clay renders and silhouette masks for the views you intend to paint. The camera metadata records the settings shared with the projector. Align each painted guide to its corresponding silhouette and preserve image dimensions and subject placement.

```sh
python3 scripts/forge.py guides boss.glb work/guides --views front,back,left,right \
  --yaw 180 --ortho-scale 1.18 --center-z 0.5
python3 scripts/forge.py overlay boss.glb work/boss-revised.glb --back rear-aligned.png \
  --yaw 180 --ortho-scale 1.18 --center-z 0.5
python3 scripts/forge.py preview work/boss-revised.glb work/inspection.png --mode both --res 384
```

The overlay takes only the painted directions and writes to a new GLB. The inspection sheet compares eight equally spaced angles at the same scale, with base color above and clay below. The `_textured.png` and `_clay.png` siblings contain each set separately.

## First installation on Apple Silicon, CPU or CUDA

Blender alone can run guides, texture overlay, eight-view inspection and stitching of an existing donor. Put Blender on PATH or set `BLENDER_BIN` to its executable. For model inference, provision a separate environment on the machine that will run the job. The following shell example prepares TripoSR with Python 3.11 or 3.12. The initial setup requires network access and downloads about 1.68 GB of model weights plus Python dependencies. Subsequent runs stay offline.

```sh
export TRIPOSR_ROOT="$HOME/.cache/opengame/triposr-runtime"
mkdir -p "$TRIPOSR_ROOT"
python3.12 -m venv "$TRIPOSR_ROOT/.venv"
export TRIPOSR_PYTHON="$TRIPOSR_ROOT/.venv/bin/python"
git clone https://github.com/VAST-AI-Research/TripoSR "$TRIPOSR_ROOT/triposr"
git -C "$TRIPOSR_ROOT/triposr" checkout --detach 107cefdc244c39106fa830359024f6a2f1c78871
"$TRIPOSR_PYTHON" -m pip install torch 'transformers==4.35.2' 'huggingface-hub>=0.23,<1' 'omegaconf>=2.3' einops imageio pillow numpy scipy scikit-image 'trimesh>=4.5' 'rembg[cpu]'
"$TRIPOSR_PYTHON" - <<'PYTHON'
import os
from pathlib import Path
from huggingface_hub import hf_hub_download
weights = Path(os.environ["TRIPOSR_ROOT"]) / "weights/triposr"
for name in ("config.yaml", "model.ckpt"):
    hf_hub_download("stabilityai/TripoSR", name, revision="5b521936b01fbe1890f6f9baed0254ab6351c04a", local_dir=weights)
hf_hub_download("facebook/dino-vitb16", "config.json")
PYTHON
python3 scripts/forge.py generate front.png work/character.glb --engine triposr --plan
```

Use a real foreground image for `front.png`. Install the appropriate PyTorch build for your CUDA driver on NVIDIA machines. On Windows point `TRIPOSR_PYTHON` at the venv's `Scripts/python.exe`. The default worker uses scikit-image marching cubes and builds one UV atlas. Supply `TRIPOSR_SOURCE` and `TRIPOSR_WEIGHTS` for pre-existing source or checkpoint directories. Keep the same Hugging Face cache for DINO's config at runtime. The generator also reads existing `local-3d-asset-forge/runtime-root` and `local-image-to-glb/runtime-root` settings under the user config directory. It can reuse an installed `local-image-to-glb/scripts/run.sh` for front-reference texturing. Set `TRIPOSR_RUNNER` to choose a compatible runner. When fusing calibrated views with that runner, an installed forge optimizer can consolidate its materials. Set `LOCAL_3D_FORGE_RUNNER` to select the optimizer. Without an optimizer the bundled TripoSR worker creates a single atlas directly.

## Hunyuan on Apple Silicon

Provision the [Hunyuan3D-2](https://github.com/Tencent-Hunyuan/Hunyuan3D-2) shape runtime in a PyTorch interpreter with MPS and [Hunyuan3D-Swift Paint](https://github.com/ZimengXiong/Hunyuan3D-Swift/tree/292331f/python/paint) in an MLX interpreter with xatlas and fast-simplification. Download the [2mv FP16 shape weights](https://huggingface.co/tencent/Hunyuan3D-2mv) and [Paint v2.0 UNet and VAE files](https://huggingface.co/tencent/Hunyuan3D-2/tree/main/hunyuan3d-paint-v2-0) separately, about 8.76 GB for the two stages. Adapt the following absolute paths in `$XDG_CONFIG_HOME/local-3d-asset-forge/hunyuan.json`. If XDG_CONFIG_HOME is unset, use `~/.config`.

```json
{
  "shape_python": "/opt/forge/shape-env/bin/python",
  "shape_source": "/opt/forge/Hunyuan3D-2",
  "shape_config": "/opt/forge/weights/2mv/config.yaml",
  "shape_weights": "/opt/forge/weights/2mv/model.fp16.safetensors",
  "paint_python": "/opt/forge/paint-env/bin/python",
  "paint_root": "/opt/forge/Hunyuan3D-Swift/python/paint",
  "paint_weights": "/opt/forge/weights/hunyuan3d-paint-v2-0"
}
```

Existing setups may also specify `adaptive_source`, the checkout for the Abstract3D shape decoder. Confirm availability with `python3 scripts/forge.py generate front.png work/hunyuan.glb --engine hunyuan --plan`. The MLX Paint adapter needs Apple Silicon. Blender-based edits can be used on any supported Blender host.
