# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

"""Workflow Copilot Agent: a chat model that inspects the serialized workflow
graph and replies with JSON graph-patch operations the frontend applies."""

from __future__ import annotations

import json
import logging
from typing import Any, Dict, List, Optional

from . import runners
from .catalog import build_catalog
from .engine import MODEL_SWAP_LOCK
from .schemas import AgentRequest, AgentResponse, GraphPatch

logger = logging.getLogger(__name__)

# The model the agent last loaded, so a later agent turn can unload it before swapping.
_agent_loaded: Optional[str] = None

_SYSTEM_PROMPT = """You are the Workflow Copilot for a visual node-based workflow builder.
You edit the user's workflow graph by returning JSON patch operations.

Node types: "language" (LLM text generation), "image", "video", "audio".
Each node has a model_id chosen from the catalog below, params, and a prompt.

Available operations (one per patch, in order):
- {"op": "add_node", "node_id": "<new id>", "node_type": "...", "model_id": "...", "params": {...}, "prompt": "...", "position": {"x": n, "y": n}}
- {"op": "update_node", "node_id": "<existing>", "model_id": "...", "params": {...}, "prompt": "..."}
- {"op": "remove_node", "node_id": "<existing>"}
- {"op": "connect_nodes", "source": "<node id>", "source_handle": "text|images|videos|audios", "target": "<node id>", "target_handle": "prompt|file|reference_image|first_frame|last_frame|reference_audio|text"}
- {"op": "disconnect_edge", "edge_id": "<existing edge id>"}

Port compatibility: every node has one output handle ("text", "images",
"videos", "audios"). A language node's "text" output is a string, or a list
of variations when its output_mode is "text_list" (downstream nodes iterate
per item). Prompts take "text"; media ports take image/video outputs.
Media ports (reference_image, first_frame, last_frame) take image/video outputs.

Reply with ONLY a JSON object: {"summary": "<one short sentence of what you changed>", "patches": [...]}.
Use empty patches when the message only asks a question."""


def _graph_context(request: AgentRequest, catalog: List[Dict[str, Any]]) -> str:
    nodes = [
        {
            "id": node.id,
            "type": node.type,
            "model_id": node.data.model_id,
            "prompt": node.data.prompt,
            "params": node.data.params,
            "output_mode": node.data.output_mode,
        }
        for node in request.nodes
    ]
    edges = [
        {
            "id": edge.id,
            "source": edge.source,
            "source_handle": edge.sourceHandle,
            "target": edge.target,
            "target_handle": edge.targetHandle,
        }
        for edge in request.edges
    ]
    models = [
        {
            "id": entry["id"],
            "kind": entry["kind"],
            "display_name": entry["display_name"],
            "capabilities": entry["capabilities"],
        }
        for entry in catalog
    ]
    return json.dumps(
        {"nodes": nodes, "edges": edges, "models": models}, indent = 2, default = str
    )


async def run_agent(request: AgentRequest, current_subject: str) -> AgentResponse:
    global _agent_loaded
    catalog = await build_catalog(current_subject)
    context = _graph_context(request, catalog)
    messages = [
        {"role": "system", "content": _SYSTEM_PROMPT},
        {
            "role": "user",
            "content": f"Current workflow graph and model catalog:\n{context}\n\nRequest: {request.message}",
        },
    ]
    async with MODEL_SWAP_LOCK:
        if _agent_loaded != request.model_id:
            if _agent_loaded is not None:
                try:
                    await runners.unload_llm(_agent_loaded, current_subject)
                except Exception:
                    logger.debug("workflow-builder: agent unload failed", exc_info = True)
            await runners.ensure_llm(request.model_id, current_subject)
            _agent_loaded = request.model_id
        content = await runners.chat(
            request.model_id,
            messages,
            current_subject,
            response_format = {"type": "json_object"},
        )
    summary, patches = _parse_reply(content)
    return AgentResponse(summary = summary, patches = patches)


def _parse_reply(content: str):
    raw = runners.strip_code_fences(content)
    try:
        parsed = json.loads(raw)
    except ValueError:
        start = raw.find("{")
        end = raw.rfind("}")
        if start == -1 or end <= start:
            return raw.strip()[:500], []
        try:
            parsed = json.loads(raw[start : end + 1])
        except ValueError:
            return raw.strip()[:500], []
    if not isinstance(parsed, dict):
        return str(parsed)[:500], []
    patches: List[GraphPatch] = []
    for item in parsed.get("patches") or []:
        if not isinstance(item, dict) or "op" not in item:
            continue
        try:
            patches.append(GraphPatch(**item))
        except Exception:
            logger.debug("workflow-builder: dropped bad patch %r", item)
    return str(parsed.get("summary") or ""), patches
