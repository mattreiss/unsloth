# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

"""VRAM-safe sequential execution engine with a dependency-valid,
model-grouped topological sort.

Only one model inference task ever runs at a time (concurrency = 1): previous
weights are unloaded before a different model loads. Among ready nodes, those
sharing the currently loaded model run first to minimise model swaps. Lifecycle
events stream to subscribers (SSE) in real time.
"""

from __future__ import annotations

import asyncio
import base64
import logging
import re
import uuid
from typing import Any, Dict, List, Optional, Tuple

from . import runners, store
from .schemas import LastRunSummary, NodeRunState, RunEvent, WorkflowRecord, utc_now

logger = logging.getLogger(__name__)

# Shared with the Workflow Copilot Agent so it never swaps the model mid-run.
MODEL_SWAP_LOCK = asyncio.Lock()

_RUNS: Dict[str, "RunState"] = {}
_GALLERY_ID_RE = re.compile(r"/gallery/([A-Za-z0-9_-]+)/file")


class RunState:
    def __init__(self, run_id: str, workflow_id: str):
        self.run_id = run_id
        self.workflow_id = workflow_id
        self.status = "running"
        self.cancel_event = asyncio.Event()
        self.events: List[RunEvent] = []
        self.seq = 0
        self.subscribers: List[asyncio.Queue] = []
        self.task: Optional[asyncio.Task] = None
        self.started_at = utc_now()
        self.finished_at: Optional[str] = None
        self.error: Optional[str] = None

    def emit(self, type: str, **fields) -> RunEvent:
        self.seq += 1
        event = RunEvent(type = type, run_id = self.run_id, seq = self.seq, **fields)
        self.events.append(event)
        for queue in list(self.subscribers):
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:
                pass
        return event


def get_run(run_id: str) -> Optional[RunState]:
    return _RUNS.get(run_id)


def start_run(workflow_id: str, record: WorkflowRecord, current_subject: str) -> str:
    run = RunState(run_id = uuid.uuid4().hex, workflow_id = workflow_id)
    _RUNS[run.run_id] = run
    run.task = asyncio.create_task(_execute(run, record, current_subject))
    return run.run_id


def cancel_run(run_id: str) -> bool:
    run = _RUNS.get(run_id)
    if run is None or run.status != "running":
        return False
    run.cancel_event.set()
    return True


def subscribe(run_id: str, last_seq: int = 0) -> Tuple[List[RunEvent], asyncio.Queue]:
    run = _RUNS[run_id]
    replay = [event for event in run.events if event.seq > last_seq]
    queue: asyncio.Queue = asyncio.Queue(maxsize = 512)
    run.subscribers.append(queue)
    return replay, queue


def unsubscribe(run_id: str, queue: asyncio.Queue) -> None:
    run = _RUNS.get(run_id)
    if run is not None and queue in run.subscribers:
        run.subscribers.remove(queue)


# ---------------------------------------------------------------- helpers


def _node_kind(node_type: str) -> str:
    return "llm" if node_type == "language" else node_type


def _model_key(node) -> Optional[str]:
    if not node.data.model_id:
        return None
    return f"{_node_kind(node.type)}:{node.data.model_id}"


def _gallery_id(url: str) -> Optional[str]:
    match = _GALLERY_ID_RE.search(url or "")
    return match.group(1) if match else None


async def _media_to_data_url(url: str, kind: str) -> Optional[str]:
    """Gallery URL -> file bytes -> base64 data URL for a media input field."""
    media_id = _gallery_id(url)
    if media_id is None:
        return None

    def read() -> Optional[Tuple[bytes, str]]:
        if kind == "video":
            from core.inference.video_gallery import video_path

            path = video_path(media_id)
            mime = "video/mp4"
        else:
            from core.inference.image_gallery import owned_image_path

            path = owned_image_path(media_id)
            mime = "image/png"
        if path is None:
            return None
        return path.read_bytes(), mime

    result = await asyncio.to_thread(read)
    if result is None:
        return None
    raw, mime = result
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


async def _resolve_input_value(value: Any, handle: str) -> Any:
    """Turn a gallery URL arriving on an image handle into a data URL."""
    if isinstance(value, str) and handle in (
        "reference_image",
        "first_frame",
        "last_frame",
        "init_image",
    ):
        kind = "video" if handle == "first_frame" and value.endswith(".mp4") else "image"
        data_url = await _media_to_data_url(value, kind)
        return data_url if data_url is not None else value
    return value


def _resolve_upload_path(value: Any):
    """Resolve a node param holding a library upload id (``upload:<id>`` or bare id) to its path."""
    if not isinstance(value, str) or not value:
        return None
    from core.library import upload_path

    upload_id = value[len("upload:") :] if value.startswith("upload:") else value
    try:
        path = upload_path(upload_id)
    except Exception:
        return None
    return path if path is not None and path.exists() else None


_TEXT_SUFFIXES = (".txt", ".md", ".markdown", ".json", ".csv", ".tsv", ".py", ".js", ".ts", ".html", ".xml", ".yaml", ".yml", ".log", ".rst", ".tex")
_IMAGE_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp")


def _read_upload_file(path):
    """Return (text, data_url) for an uploaded file based on its extension."""
    suffix = path.suffix.lower()
    if suffix in _IMAGE_SUFFIXES:
        mime = {
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".webp": "image/webp",
            ".gif": "image/gif",
            ".bmp": "image/bmp",
        }[suffix]
        data_url = f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"
        return None, data_url
    try:
        return path.read_text(errors = "replace"), None
    except Exception:
        return None, None


# ---------------------------------------------------------------- execution


async def _execute(run: RunState, record: WorkflowRecord, subject: str) -> None:
    nodes = {node.id: node for node in record.nodes}
    run.emit(
        "workflow_started",
        message = f"Running {record.name}",
        outputs = {"node_ids": [node.id for node in record.nodes]},
    )
    outputs_by_node: Dict[str, Dict[str, Any]] = {}
    loaded_key: Optional[str] = None
    load_tokens: Dict[str, str] = {}
    try:
        in_degree = {
            node.id: sum(1 for edge in record.edges if edge.target == node.id)
            for node in record.nodes
        }
        ready = [node.id for node in record.nodes if in_degree[node.id] == 0]
        remaining = {node.id for node in record.nodes}
        while remaining:
            if run.cancel_event.is_set():
                break
            if not ready:
                raise RuntimeError("Workflow graph contains a cycle")
            # Model affinity first: reuse the resident model before swapping.
            ready.sort(
                key = lambda node_id: (
                    0 if (_model_key(nodes[node_id]) is not None
                          and _model_key(nodes[node_id]) == loaded_key) else 1,
                    nodes[node_id].position.get("y", 0),
                    nodes[node_id].position.get("x", 0),
                    node_id,
                )
            )
            node_id = ready.pop(0)
            node = nodes[node_id]
            remaining.discard(node_id)
            key = _model_key(node)
            async with MODEL_SWAP_LOCK:
                if key is not None and key != loaded_key:
                    run.emit("model_loading", node_id = node_id, model = key)
                    if loaded_key is not None:
                        await _unload(loaded_key, load_tokens, subject)
                    await _load(key, load_tokens, subject)
                    loaded_key = key
            node_outputs = await _run_node(run, node, record, nodes, outputs_by_node, subject)
            outputs_by_node[node_id] = node_outputs
            for edge in record.edges:
                if edge.source == node_id:
                    in_degree[edge.target] -= 1
                    if in_degree[edge.target] == 0:
                        ready.append(edge.target)
        if run.cancel_event.is_set():
            run.status = "cancelled"
            run.emit("workflow_cancelled", message = "Workflow cancelled")
        else:
            run.status = "completed"
            run.emit("workflow_completed", message = "Workflow completed")
    except asyncio.CancelledError:
        run.status = "cancelled"
        run.emit("workflow_cancelled", message = "Workflow cancelled")
        raise
    except Exception as exc:
        logger.exception("workflow-builder: run failed")
        run.status = "failed"
        run.error = str(exc)
        run.emit("workflow_failed", message = str(exc))
    finally:
        run.finished_at = utc_now()
        async with MODEL_SWAP_LOCK:
            if loaded_key is not None:
                try:
                    await _unload(loaded_key, load_tokens, subject)
                except Exception:
                    logger.debug("workflow-builder: final unload failed", exc_info = True)
        try:
            await store.save_run_summary(
                record.id,
                LastRunSummary(
                    run_id = run.run_id,
                    status = run.status,
                    started_at = run.started_at,
                    finished_at = run.finished_at,
                    error = run.error,
                ),
            )
        except Exception:
            logger.debug("workflow-builder: run summary save failed", exc_info = True)


async def _unload(key: str, load_tokens: Dict[str, str], subject: str) -> None:
    kind, path = key.split(":", 1)
    if kind == "llm" or kind == "audio":
        await runners.unload_llm(path, subject)
    elif kind == "image":
        await runners.unload_image(load_tokens.pop("image", ""), subject)
    elif kind == "video":
        await runners.unload_video(load_tokens.pop("video", ""), subject)


async def _load(key: str, load_tokens: Dict[str, str], subject: str) -> None:
    kind, path = key.split(":", 1)
    if kind == "llm":
        await runners.ensure_llm(path, subject)
    elif kind == "audio":
        await runners.load_audio(path, subject)
    elif kind == "image":
        token = f"wf-{run_token()}"
        await runners.load_image(path, token, subject)
        load_tokens["image"] = token
    elif kind == "video":
        token = f"wf-{run_token()}"
        await runners.load_video(path, token, subject)
        load_tokens["video"] = token


def run_token() -> str:
    import uuid

    return uuid.uuid4().hex[:16]


# ---------------------------------------------------------------- per node


def _streams_for_node(record: WorkflowRecord, node, outputs_by_node) -> Dict[str, List[Any]]:
    streams: Dict[str, List[Any]] = {}
    for edge in record.edges:
        if edge.target != node.id:
            continue
        source_outputs = outputs_by_node.get(edge.source) or {}
        value = source_outputs.get(edge.sourceHandle or "")
        if value is None:
            continue
        handle = edge.targetHandle or "prompt"
        if isinstance(value, list):
            streams.setdefault(handle, []).extend(value)
        else:
            streams.setdefault(handle, []).append(value)
    return streams


def _zipped(streams: Dict[str, List[Any]], count: int) -> Dict[str, Any]:
    """Zip list inputs index-by-index; broadcast length-1 lists; pad with None."""
    zipped: Dict[str, Any] = {}
    for handle, values in streams.items():
        if not values:
            zipped[handle] = None
        elif len(values) == 1:
            zipped[handle] = values[0]
        else:
            zipped[handle] = values[count] if count < len(values) else values[-1]
    return zipped


async def _run_node(
    run: RunState,
    node,
    record: WorkflowRecord,
    nodes: Dict[str, Any],
    outputs_by_node: Dict[str, Dict[str, Any]],
    subject: str,
) -> Dict[str, Any]:
    streams = _streams_for_node(record, node, outputs_by_node)
    lists = [values for values in streams.values() if values]
    count = max((len(values) for values in lists), default = 1)
    run.emit("node_started", node_id = node.id, total = count)
    outputs: Dict[str, Any] = {}
    try:
        if node.type == "language":
            outputs = await _run_language(run, node, streams, count, subject)
        elif node.type == "image":
            outputs = await _run_image(run, node, streams, count, subject)
        elif node.type == "video":
            outputs = await _run_video(run, node, streams, count, subject)
        elif node.type == "audio":
            outputs = await _run_audio(run, node, streams, count, subject)
        else:
            raise RuntimeError(f"Unknown node type {node.type}")
    except Exception as exc:
        run.emit("node_failed", node_id = node.id, message = str(exc))
        raise
    run.emit("node_completed", node_id = node.id, outputs = outputs)
    return outputs


async def _run_language(run, node, streams, count, subject) -> Dict[str, Any]:
    model_path = node.data.model_id
    if not model_path:
        raise RuntimeError("Language node has no model selected")
    file_values = streams.get("file") or []
    file_text = ""
    file_image_url = None
    for value in file_values:
        if isinstance(value, str) and not value.startswith("data:") and "/gallery/" in value:
            file_image_url = value
        elif isinstance(value, str):
            file_text += value + "\n"
    attached = _resolve_upload_path((node.data.params or {}).get("file_path"))
    if attached is not None:
        attached_text, attached_image = _read_upload_file(attached)
        if attached_text:
            file_text += attached_text + "\n"
        elif attached_image:
            file_image_url = attached_image
    texts: List[str] = []
    items: List[str] = []
    for index in range(count):
        if run.cancel_event.is_set():
            raise asyncio.CancelledError()
        prompt = node.data.prompt or "{{input}}"
        prompt = prompt.replace("{{input}}", file_text.strip())
        messages: List[Dict[str, Any]] = [{"role": "user", "content": prompt}]
        if file_image_url is not None:
            data_url = (
                file_image_url
                if file_image_url.startswith("data:")
                else await _media_to_data_url(file_image_url, "image")
            )
            if data_url is not None:
                messages[0]["content"] = [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": data_url}},
                ]
        response_format = None
        if node.data.output_mode == "text_list":
            response_format = {"type": "json_object"}
            messages[0]["content"] = (
                f"{messages[0]['content'] if isinstance(messages[0]['content'], str) else prompt}\n"
                f"Return exactly {node.data.variations} distinct variations as JSON: "
                '{{ "items": ["...", "..."] }}. No other text.'
            )
        content = await runners.chat(
            model_path, messages, subject, response_format = response_format
        )
        if node.data.output_mode == "text_list":
            items.extend(runners.parse_items(content))
        else:
            texts.append(content)
        run.emit("node_item_progress", node_id = node.id, item = index + 1, total = count)
    return {
        # Single "text" output: a string in text mode, a list of variations
        # when Text List mode is on. Downstream nodes zip lists, so edges
        # never need rewiring when the toggle changes.
        "text": items if node.data.output_mode == "text_list" else "\n\n".join(texts),
    }


async def _run_image(run, node, streams, count, subject) -> Dict[str, Any]:
    from models.inference import DiffusionGenerateRequest

    model_path = node.data.model_id
    if not model_path:
        raise RuntimeError("Image node has no model selected")
    params = node.data.params or {}
    workflow = params.get("workflow") or None
    mask_data_url = None
    attached_mask = _resolve_upload_path(params.get("mask_image"))
    if attached_mask is not None:
        _, mask_image = _read_upload_file(attached_mask)
        mask_data_url = mask_image
    urls: List[str] = []
    for index in range(count):
        if run.cancel_event.is_set():
            raise asyncio.CancelledError()
        item = _zipped(streams, index)
        prompt = item.get("prompt") or node.data.prompt
        reference = item.get("reference_image")
        if reference is None:
            attached_ref = _resolve_upload_path(params.get("reference_image"))
            if attached_ref is not None:
                _, reference = _read_upload_file(attached_ref)
        reference_images = None
        if reference is not None:
            reference_images = [reference] if isinstance(reference, str) else list(reference)
        init_data_url = None
        init_value = item.get("init_image")
        if isinstance(init_value, str) and init_value:
            init_data_url = (
                init_value
                if init_value.startswith("data:")
                else await _media_to_data_url(init_value, "image")
            )
        if init_data_url is None:
            attached_init = _resolve_upload_path(params.get("init_image"))
            if attached_init is not None:
                _, init_image = _read_upload_file(attached_init)
                init_data_url = init_image
        request = DiffusionGenerateRequest(
            prompt = prompt or "a placeholder prompt",
            negative_prompt = params.get("negative_prompt"),
            width = int(params.get("width") or 1024),
            height = int(params.get("height") or 1024),
            steps = int(params.get("steps") or 9),
            guidance = float(params.get("guidance") or 0.0),
            batch_size = 1,
            reference_images = reference_images,
            init_image = init_data_url,
            mask_image = mask_data_url,
        )
        if workflow in ("edit", "reference", "outpaint"):
            request.workflow = workflow
        strength = params.get("strength")
        if isinstance(strength, (int, float)) and 0.0 < float(strength) <= 1.0:
            request.strength = float(strength)
        upscale = params.get("upscale")
        if isinstance(upscale, (int, float)) and 1.0 <= float(upscale) <= 4.0:
            request.upscale = float(upscale)
        seed = params.get("seed")
        if isinstance(seed, int) and seed >= 0:
            request.seed = seed
        generated = await runners.generate_image_urls(request, subject)
        urls.extend(generated)
        run.emit("node_item_progress", node_id = node.id, item = index + 1, total = count)
    return {"images": urls}


async def _run_video(run, node, streams, count, subject) -> Dict[str, Any]:
    from models.inference import VideoGenerateRequest

    model_path = node.data.model_id
    if not model_path:
        raise RuntimeError("Video node has no model selected")
    params = node.data.params or {}
    urls: List[str] = []
    for index in range(count):
        if run.cancel_event.is_set():
            raise asyncio.CancelledError()
        item = _zipped(streams, index)
        prompt = item.get("prompt") or node.data.prompt
        first_frame = await _resolve_input_value(item.get("first_frame"), "first_frame")
        if first_frame is None:
            attached_first = _resolve_upload_path(params.get("first_frame"))
            if attached_first is not None:
                _, first_frame = _read_upload_file(attached_first)
        last_frame = await _resolve_input_value(item.get("last_frame"), "last_frame")
        if last_frame is None:
            attached_last = _resolve_upload_path(params.get("last_frame"))
            if attached_last is not None:
                _, last_frame = _read_upload_file(attached_last)
        reference = item.get("reference_image")
        if reference is None:
            attached_ref = _resolve_upload_path(params.get("reference_image"))
            if attached_ref is not None:
                _, reference = _read_upload_file(attached_ref)
        reference_images = None
        if reference is not None:
            reference_images = [reference] if isinstance(reference, str) else list(reference)
        # Models accepting both frames and references run one task at a time:
        # drop the other input kind so the load picks the right task.
        if params.get("video_task") == "ref2va":
            first_frame = last_frame = None
        elif params.get("video_task") == "fl2va":
            reference_images = None
        request = VideoGenerateRequest(
            prompt = prompt or "a placeholder prompt",
            negative_prompt = params.get("negative_prompt"),
            width = params.get("width"),
            height = params.get("height"),
            num_frames = params.get("num_frames"),
            fps = params.get("fps"),
            steps = params.get("steps"),
            guidance = params.get("guidance"),
            first_frame = first_frame if isinstance(first_frame, str) else None,
            last_frame = last_frame if isinstance(last_frame, str) else None,
            reference_images = reference_images,
        )
        seed = params.get("seed")
        if isinstance(seed, int) and seed >= 0:
            request.seed = seed
        video_id = await runners.generate_video_clip(request, subject)
        url = await runners.poll_video_clip(video_id, subject, run.cancel_event)
        urls.append(url)
        run.emit("node_item_progress", node_id = node.id, item = index + 1, total = count)
    return {"videos": urls}


def _audio_bytes_for(value: Any) -> Optional[bytes]:
    """Resolve a stream value (workflow output URL, gallery URL, upload handle,
    data URL) to raw file bytes for registration as an audio input."""
    if not isinstance(value, str) or not value:
        return None
    if value.startswith("data:"):
        try:
            return base64.b64decode(value.split(",", 1)[1])
        except Exception:
            return None
    if value.startswith("/api/workflows/outputs/"):
        from utils.paths.storage_roots import account_path

        parts = value.strip("/").split("/")
        if len(parts) >= 5:
            path = account_path("workflows/outputs") / parts[3] / parts[4]
            return path.read_bytes() if path.is_file() else None
        return None
    if "/gallery/" in value:
        media_id = _gallery_id(value)
        if media_id is None:
            return None
        try:
            from core.inference.image_gallery import owned_image_path
            from core.inference.video_gallery import video_path

            for resolver in (owned_image_path, video_path):
                path = resolver(media_id)
                if path is not None and path.is_file():
                    return path.read_bytes()
        except Exception:
            return None
        return None
    path = _resolve_upload_path(value)
    return path.read_bytes() if path is not None else None


async def _register_audio_input(data: bytes, name: str) -> str:
    from core.inference import audio_inputs

    async def chunks():
        yield data

    record, _created = await audio_inputs.save_stream(chunks(), name)
    return record["id"]


async def _audio_ref_for(item: Dict[str, Any], handle: str, params: Dict[str, Any]) -> Optional[Dict[str, str]]:
    """Resolve an audio port (edge value first, attached upload second) to an
    ``{"input_id": ...}`` source reference."""
    value = item.get(handle)
    if value is None:
        value = params.get(handle)
    data = _audio_bytes_for(value)
    if data is None:
        return None
    return {"input_id": await _register_audio_input(data, f"{handle}.wav")}


async def _run_audio(run, node, streams, count, subject) -> Dict[str, Any]:
    from models.inference import (
        AudioConvertParams,
        AudioInputTranscribeRequest,
        AudioRunEdit,
        AudioRunInputs,
        AudioRunRequest,
        AudioSourceRef,
    )
    from routes.inference import run_audio_workflow, transcribe_audio_input

    model_path = node.data.model_id
    if not model_path:
        raise RuntimeError("Audio node has no model selected")
    params = node.data.params or {}
    workflow = params.get("workflow") or "speak"
    audios: List[str] = []
    texts: List[str] = []
    for index in range(count):
        if run.cancel_event.is_set():
            raise asyncio.CancelledError()
        item = _zipped(streams, index)
        text = item.get("text") or node.data.prompt or None
        if workflow == "transcribe":
            ref = await _audio_ref_for(item, "source", params)
            if ref is None:
                raise RuntimeError("Transcribe needs an audio input")
            result = await transcribe_audio_input(
                ref["input_id"],
                AudioInputTranscribeRequest(model = model_path),
                runners.minimal_request(),
                current_subject = subject,
            )
            texts.append(result.text)
            run.emit("node_item_progress", node_id = node.id, item = index + 1, total = count)
            continue
        inputs = AudioRunInputs()
        if workflow in ("speak", "clone"):
            voice_id = params.get("voice_id")
            if workflow == "clone":
                ref = await _audio_ref_for(item, "reference", params)
                if ref is None:
                    raise RuntimeError("Clone needs a reference audio")
                inputs.reference = AudioSourceRef(**ref)
            elif voice_id:
                inputs.reference = AudioSourceRef(voice_id = str(voice_id))
        elif workflow == "edit":
            ref = await _audio_ref_for(item, "source", params)
            if ref is None:
                raise RuntimeError("Edit needs an audio input")
            inputs.source = AudioSourceRef(**ref)
        elif workflow == "convert":
            source = await _audio_ref_for(item, "source", params)
            if source is None:
                raise RuntimeError("Convert needs a source audio")
            inputs.source = AudioSourceRef(**source)
            target = await _audio_ref_for(item, "target", params)
            if target is not None:
                inputs.target = AudioSourceRef(**target)
        elif workflow == "separate":
            ref = await _audio_ref_for(item, "source", params)
            if ref is None:
                raise RuntimeError("Separate needs an audio input")
            inputs.source = AudioSourceRef(**ref)
        body = AudioRunRequest(
            workflow = workflow,  # type: ignore[arg-type]
            model = model_path,
            text = text if workflow not in ("separate", "convert") else None,
            inputs = inputs,
        )
        if workflow == "edit":
            body.edit = AudioRunEdit(
                mode = "words",
                instructions = [text] if text else None,
            )
        elif workflow == "convert":
            body.convert = AudioConvertParams(
                mode = params.get("convert_mode") or "speech",
                pitch = params.get("pitch") if isinstance(params.get("pitch"), int) else None,
                pitch_auto = bool(params.get("pitch_auto")),
            )
        elif workflow == "music":
            body.lyrics = params.get("lyrics") or None
            body.instrumental = bool(params.get("instrumental"))
        response = await run_audio_workflow(body, runners.minimal_request(), subject)
        audios.extend(clip.url for clip in response.clips)
        run.emit("node_item_progress", node_id = node.id, item = index + 1, total = count)
    if workflow == "transcribe":
        return {"text": "\n\n".join(texts)}
    return {"audios": audios}
