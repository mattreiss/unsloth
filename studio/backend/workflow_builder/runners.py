# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

"""Sequential inference wrappers: call the existing route handlers in-process
with a minimal Request, so the engine reuses the real load / generate / unload
paths without an HTTP or auth hop."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import Request

logger = logging.getLogger(__name__)


def minimal_request(body: bytes = b"") -> Request:
    async def receive():
        return {"type": "http.request", "body": body, "more_body": False}

    # Load paths read `request.app.state` (parallel-slot settings, ...); the real
    # FastAPI app is importable via `main`, so carry it (fall back to a stub).
    import sys
    from types import SimpleNamespace

    app = getattr(sys.modules.get("main"), "app", None) or SimpleNamespace(
        state = SimpleNamespace()
    )
    return Request(
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/",
            "headers": [],
            "query_string": b"",
            "app": app,
        },
        receive = receive,
    )


# ---------------------------------------------------------------- language


async def ensure_llm(model_path: str, current_subject: str) -> None:
    from models.inference import LoadRequest
    from routes.inference import load_model

    await load_model(
        LoadRequest(model_path = model_path),
        minimal_request(),
        current_subject = current_subject,
    )


async def unload_llm(model_path: str, current_subject: str) -> None:
    from models.inference import UnloadRequest
    from routes.inference import _unload_model_impl

    await _unload_model_impl(
        UnloadRequest(model_path = model_path, force_cancel_active = True),
        current_subject,
    )


async def chat(
    model_path: str,
    messages: List[Dict[str, Any]],
    current_subject: str,
    *,
    response_format: Optional[Dict[str, Any]] = None,
    temperature: Optional[float] = None,
    max_tokens: Optional[int] = None,
    seed: Optional[int] = None,
) -> str:
    from models.inference import ChatCompletionRequest, ChatMessage
    from routes.inference import openai_chat_completions

    payload = ChatCompletionRequest(
        model = model_path,
        messages = [ChatMessage(role = m["role"], content = m["content"]) for m in messages],
        stream = False,
        response_format = response_format,
    )
    if temperature is not None:
        payload.temperature = temperature
    if max_tokens is not None:
        payload.max_tokens = max_tokens
    if seed is not None:
        payload.seed = seed
    response = await openai_chat_completions(
        payload, minimal_request(), current_subject = current_subject
    )
    body = json.loads(response.body)
    choices = body.get("choices") or []
    if not choices:
        raise RuntimeError("Language model returned no choices")
    content = (choices[0].get("message") or {}).get("content")
    if content is None:
        raise RuntimeError("Language model returned empty content")
    return content if isinstance(content, str) else str(content)


def strip_code_fences(text: str) -> str:
    stripped = text.strip()
    if stripped.startswith("```"):
        lines = stripped.splitlines()
        lines = [line for line in lines if not line.strip().startswith("```")]
        stripped = "\n".join(lines).strip()
    return stripped


def parse_items(content: str) -> List[str]:
    """Parse a ``{"items": string[]}`` answer, tolerating markdown code fences."""
    raw = strip_code_fences(content)
    try:
        parsed = json.loads(raw)
    except ValueError:
        start = raw.find("{")
        end = raw.rfind("}")
        if start == -1 or end <= start:
            raise RuntimeError("Language model did not return a JSON object")
        parsed = json.loads(raw[start : end + 1])
    if isinstance(parsed, list):
        return [str(item) for item in parsed]
    items = parsed.get("items") if isinstance(parsed, dict) else None
    if not isinstance(items, list):
        raise RuntimeError('Language model JSON has no "items" list')
    return [str(item) for item in items]


# ---------------------------------------------------------------- image


async def load_image(model_path: str, load_token: str, current_subject: str) -> None:
    from models.inference import DiffusionLoadRequest
    from routes.inference import load_diffusion_model

    await load_diffusion_model(
        DiffusionLoadRequest(model_path = model_path, load_token = load_token),
        current_subject = current_subject,
        via_api_key = False,
    )


async def generate_image_urls(request: Any, current_subject: str) -> List[str]:
    from routes.inference import generate_diffusion_image

    response = await generate_diffusion_image(
        request, minimal_request(), current_subject = current_subject
    )
    return [image.url for image in response.images]


async def unload_image(load_token: str, current_subject: str) -> None:
    from models.inference import MediaUnloadRequest
    from routes.inference import unload_diffusion_model

    await unload_diffusion_model(
        MediaUnloadRequest(expected_load_id = load_token),
        current_subject = current_subject,
        via_api_key = False,
    )


# ---------------------------------------------------------------- video


async def load_video(model_path: str, load_token: str, current_subject: str) -> None:
    from models.inference import VideoLoadRequest
    from routes.video import load_video_model

    await load_video_model(
        VideoLoadRequest(model_path = model_path, load_token = load_token),
        current_subject = current_subject,
        via_api_key = False,
    )


async def generate_video_clip(request: Any, current_subject: str) -> str:
    from routes.video import generate_video

    response = await generate_video(request, current_subject = current_subject, hf_token = None)
    if not response.video_id:
        raise RuntimeError("Video generation returned no video_id")
    return response.video_id


async def poll_video_clip(
    video_id: str,
    current_subject: str,
    cancel_event: asyncio.Event,
) -> str:
    """Poll the video progress route until the clip completes or fails."""
    from routes.video import cancel_video_generation, video_generate_progress

    cancelled = False
    while True:
        if cancel_event.is_set() and not cancelled:
            cancelled = True
            try:
                await cancel_video_generation(
                    minimal_request(json.dumps({"video_id": video_id}).encode()),
                    current_subject = current_subject,
                )
            except Exception:
                logger.debug("workflow-builder: video cancel failed", exc_info = True)
        progress = await video_generate_progress(
            current_subject = current_subject, video_id = video_id, preview = False
        )
        if progress.phase == "completed":
            if progress.video is None:
                raise RuntimeError("Video generation completed without a gallery record")
            return progress.video.url
        if progress.phase == "failed":
            raise RuntimeError(progress.error or "Video generation failed")
        await asyncio.sleep(1.5)


async def unload_video(load_token: str, current_subject: str) -> None:
    from models.inference import MediaUnloadRequest
    from routes.video import unload_video_model

    await unload_video_model(
        MediaUnloadRequest(expected_load_id = load_token),
        current_subject = current_subject,
        via_api_key = False,
    )


# ---------------------------------------------------------------- audio


async def load_audio(model_path: str, current_subject: str) -> None:
    from models.inference import LoadRequest
    from routes.inference import load_model

    await load_model(
        LoadRequest(model_path = model_path),
        minimal_request(),
        current_subject = current_subject,
    )


async def generate_audio_b64(payload: Any, current_subject: str) -> str:
    from routes.inference import generate_audio

    response = await generate_audio(payload, minimal_request(), current_subject = current_subject)
    body = json.loads(response.body)
    audio = body.get("audio") or {}
    data = audio.get("data")
    if not data:
        raise RuntimeError("Audio generation returned no audio data")
    return data if isinstance(data, str) else base64.b64encode(bytes(data)).decode("ascii")


def write_wav(out_path: Path, b64: str) -> None:
    out_path.parent.mkdir(parents = True, exist_ok = True)
    out_path.write_bytes(base64.b64decode(b64))
