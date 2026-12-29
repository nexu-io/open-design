#!/usr/bin/env python3
"""Lightweight OpenAI-compatible streaming HTTP server for local MLX-VLM models.

Zero Ollama dependency: loads a locally downloaded MLX 4-bit VLM directory
(e.g. ~/.opentv/openskydive/mlx-vlm/qwen2.5-vl-7b-4bit) and serves:
  - GET /
  - GET /v1/models
  - POST /v1/chat/completions  (stream=true SSE and stream=false JSON)
"""

from __future__ import annotations

import argparse
import base64
import hmac
import secrets
import json
import os
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from mlx_vlm import generate, load, stream_generate
from mlx_vlm.prompt_utils import apply_chat_template
from mlx_vlm.utils import load_config

MODEL_LOCK = threading.Lock()
MODEL = None
PROCESSOR = None
CONFIG = None
MODEL_ID = "qwen2.5-vl-7b-4bit"
MODEL_DIR = ""


def extract_prompt_and_images(messages: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[str], list[str]]:
    """Convert OpenAI chat messages (with data-URI image_url parts) to mlx_vlm format, image paths, and owned temp paths."""
    formatted_msgs: list[dict[str, Any]] = []
    image_paths: list[str] = []
    owned_temp_paths: list[str] = []

    for msg in messages:
        role = str(msg.get("role") or "user")
        content = msg.get("content")
        if isinstance(content, str):
            formatted_msgs.append({"role": role, "content": content})
            continue
        if not isinstance(content, list):
            formatted_msgs.append({"role": role, "content": ""})
            continue

        text_parts: list[str] = []
        image_count = 0
        for part in content:
            if isinstance(part, str):
                text_parts.append(part)
                continue
            if not isinstance(part, dict):
                continue
            ptype = part.get("type")
            if ptype == "text" and isinstance(part.get("text"), str):
                text_parts.append(part["text"])
            elif ptype == "image_url":
                img_obj = part.get("image_url")
                url = img_obj.get("url") if isinstance(img_obj, dict) else (img_obj if isinstance(img_obj, str) else "")
                if not url:
                    continue
                if url.startswith("data:image/"):
                    header, _, b64_data = url.partition(",")
                    ext = ".jpg" if "jpeg" in header or "jpg" in header else ".png"
                    raw = base64.b64decode(b64_data)
                    fd, tmp_path = tempfile.mkstemp(prefix="openskydive_vlm_", suffix=ext)
                    with os.fdopen(fd, "wb") as fh:
                        fh.write(raw)
                    image_paths.append(tmp_path)
                    owned_temp_paths.append(tmp_path)
                    image_count += 1
                elif os.path.exists(url):
                    # Caller-supplied paths are strictly read-only and never tracked for deletion.
                    image_paths.append(url)
                    image_count += 1

        joined_text = "\n".join(text_parts).strip()
        if image_count > 0:
            items: list[dict[str, Any]] = [{"type": "image"} for _ in range(image_count)]
            if joined_text:
                items.append({"type": "text", "text": joined_text})
            formatted_msgs.append({"role": role, "content": items})
        else:
            formatted_msgs.append({"role": role, "content": joined_text})

    return formatted_msgs, image_paths, owned_temp_paths


class VlmRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep stdout/stderr clean unless debugging.
        if os.environ.get("MLX_VLM_VERBOSE") == "1":
            super().log_message(format, *args)

    def _send_json(self, code: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _authorized(self) -> bool:
        value = self.headers.get("Authorization", "").encode("utf-8")
        if hmac.compare_digest(value, self.server.authorization):
            return True
        self.close_connection = True
        self._send_json(401, {"error": "authentication required"})
        return False

    def do_GET(self) -> None:
        if not self._authorized():
            return
        if self.path in ("/", "/health"):
            self._send_json(
                200,
                {
                    "ok": True,
                    "ready": MODEL is not None,
                    "model": MODEL_ID,
                    "modelDir": MODEL_DIR,
                    "engine": "mlx-vlm",
                },
            )
            return
        if self.path.startswith("/v1/models"):
            self._send_json(
                200,
                {
                    "object": "list",
                    "data": [
                        {
                            "id": MODEL_ID,
                            "object": "model",
                            "owned_by": "openskydive-local",
                        }
                    ],
                },
            )
            return
        self._send_json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if not self._authorized():
            return
        if not self.path.startswith("/v1/chat/completions"):
            self._send_json(404, {"error": "not found"})
            return

        content_len = int(self.headers.get("Content-Length") or "0")
        raw_body = self.rfile.read(content_len) if content_len > 0 else b"{}"
        try:
            body = json.loads(raw_body.decode("utf-8"))
        except Exception as exc:
            self._send_json(400, {"error": f"invalid json: {exc}"})
            return

        messages = body.get("messages")
        if not isinstance(messages, list) or not messages:
            self._send_json(400, {"error": "missing messages"})
            return

        stream = bool(body.get("stream", False))
        max_tokens = int(body.get("max_tokens") or 420)
        temperature = float(body.get("temperature") if body.get("temperature") is not None else 0.1)

        formatted_msgs, image_paths, owned_temp_paths = extract_prompt_and_images(messages)
        created = int(time.time())
        req_id = f"chatcmpl-{uuid.uuid4().hex[:12]}"

        try:
            prompt = apply_chat_template(
                PROCESSOR,
                CONFIG,
                formatted_msgs,
                num_images=len(image_paths),
            )
            images_arg = image_paths if image_paths else None

            if not stream:
                with MODEL_LOCK:
                    res = generate(
                        MODEL,
                        PROCESSOR,
                        prompt,
                        image=images_arg,
                        max_tokens=max_tokens,
                        temperature=temperature,
                        verbose=False,
                    )
                text = res.text if hasattr(res, "text") else str(res)
                self._send_json(
                    200,
                    {
                        "id": req_id,
                        "object": "chat.completion",
                        "created": created,
                        "model": MODEL_ID,
                        "choices": [
                            {
                                "index": 0,
                                "message": {"role": "assistant", "content": text},
                                "finish_reason": "stop",
                            }
                        ],
                    },
                )
                return

            # Stream token-by-token via Server-Sent Events (OpenAI SSE format).
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()

            with MODEL_LOCK:
                for chunk in stream_generate(
                    MODEL,
                    PROCESSOR,
                    prompt,
                    image=images_arg,
                    max_tokens=max_tokens,
                    temperature=temperature,
                ):
                    piece = chunk.text if hasattr(chunk, "text") else str(chunk)
                    if not piece:
                        continue
                    evt = {
                        "id": req_id,
                        "object": "chat.completion.chunk",
                        "created": created,
                        "model": MODEL_ID,
                        "choices": [
                            {
                                "index": 0,
                                "delta": {"content": piece},
                                "finish_reason": None,
                            }
                        ],
                    }
                    self.wfile.write(f"data: {json.dumps(evt, ensure_ascii=False)}\n\n".encode("utf-8"))
                    self.wfile.flush()

            done_evt = {
                "id": req_id,
                "object": "chat.completion.chunk",
                "created": created,
                "model": MODEL_ID,
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            }
            self.wfile.write(f"data: {json.dumps(done_evt, ensure_ascii=False)}\n\n".encode("utf-8"))
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        except BrokenPipeError:
            pass
        except Exception as exc:
            try:
                self._send_json(500, {"error": str(exc)})
            except Exception:
                pass
        finally:
            for p in owned_temp_paths:
                try:
                    os.unlink(p)
                except OSError:
                    pass


def main() -> None:
    global MODEL, PROCESSOR, CONFIG, MODEL_ID, MODEL_DIR

    parser = argparse.ArgumentParser(description="OpenSkydive local MLX-VLM OpenAI server")
    parser.add_argument("--model", required=True, help="Path to local MLX VLM model directory")
    parser.add_argument("--model-id", default="qwen2.5-vl-7b-4bit", help="Exposed model identifier")
    args = parser.parse_args()

    MODEL_DIR = os.path.abspath(args.model)
    MODEL_ID = args.model_id

    t0 = time.time()
    print(f"[mlx-vlm] Loading {MODEL_DIR} ...", flush=True)
    MODEL, PROCESSOR = load(MODEL_DIR)
    CONFIG = load_config(MODEL_DIR)
    server = ThreadingHTTPServer(("127.0.0.1", 0), VlmRequestHandler)
    token = secrets.token_urlsafe(32)
    server.authorization = ("Bearer " + token).encode("ascii")
    with os.fdopen(3, "wb") as channel:
        channel.write(f"{server.server_port} {token}".encode("ascii"))
    print(f"[mlx-vlm] Ready in {time.time() - t0:.2f}s", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
