# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

"""Model catalog for the workflow builder: one entry per modality, reusing the
same registries the Chat / Image / Video / Audio pages read."""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Dict, List

logger = logging.getLogger(__name__)


async def build_catalog(current_subject: str) -> List[Dict[str, Any]]:
    entries: List[Dict[str, Any]] = []
    entries.extend(await _llm_entries(current_subject))
    entries.extend(await _media_entries())
    entries.extend(await _audio_entries())
    return entries


async def _llm_entries(current_subject: str) -> List[Dict[str, Any]]:
    from routes.models import list_models

    entries: List[Dict[str, Any]] = []
    try:
        listing = await list_models(current_subject = current_subject)
    except Exception:
        logger.debug("workflow-builder: model list failed", exc_info = True)
        return entries
    for model in listing.models:
        if model.is_embedding or model.is_lora or model.is_decision or model.is_audio:
            continue
        if model.model_type is not None and model.model_type not in ("text", "vision"):
            continue
        entries.append(
            {
                "id": model.id,
                "kind": "llm",
                "display_name": model.name or model.id,
                "is_vision": bool(model.is_vision),
                "capabilities": {},
            }
        )
    return entries


async def _media_entries() -> List[Dict[str, Any]]:
    from core.inference.media_catalog import media_catalog_payload
    from core.inference.video_families import _FAMILIES as VIDEO_FAMILIES
    from core.inference.video_families import (
        video_family_accepts_first_frame,
        video_family_accepts_last_frame,
    )
    from core.inference.diffusion import _family_workflows
    from core.inference.diffusion_conditioning import conditioning_capabilities
    from core.inference.diffusion_families import _FAMILIES as IMAGE_FAMILIES

    try:
        media = await asyncio.to_thread(media_catalog_payload)
    except Exception:
        logger.debug("workflow-builder: media catalog failed", exc_info = True)
        return []
    families = {family.name: family for family in VIDEO_FAMILIES}
    image_families = {family.name: family for family in IMAGE_FAMILIES}
    entries: List[Dict[str, Any]] = []
    for row in media.models:
        if row.kind == "image":
            capabilities: Dict[str, Any] = {}
            image_family = image_families.get(row.family)
            if image_family is not None:
                try:
                    workflows = _family_workflows(image_family)
                    capabilities = {
                        "workflows": workflows,
                        "conditioning": conditioning_capabilities(image_family, workflows),
                    }
                except Exception:
                    logger.debug(
                        "workflow-builder: image capabilities failed for %s", row.id, exc_info = True
                    )
            entries.append(
                {
                    "id": row.id,
                    "kind": "image",
                    "display_name": row.display_name,
                    "is_vision": False,
                    "capabilities": capabilities,
                }
            )
            continue
        family = families.get(row.family)
        capabilities: Dict[str, Any] = {}
        if family is not None:
            capabilities = {
                "first_frame": video_family_accepts_first_frame(family),
                "last_frame": video_family_accepts_last_frame(family),
                "references": bool(family.supports_references),
                "default_steps": family.default_steps,
                "default_guidance": family.default_guidance,
                "default_num_frames": family.default_num_frames,
                "default_fps": family.default_fps,
                "fps_choices": list(family.fps_choices),
                "resolution_presets": [list(preset) for preset in family.resolution_presets],
                "duration_presets": list(family.duration_presets),
                "frame_step": family.frame_step,
                "frame_offset": family.frame_offset,
                "min_num_frames": family.min_num_frames,
                "max_num_frames": family.max_num_frames,
            }
        entries.append(
            {
                "id": row.id,
                "kind": "video",
                "display_name": row.display_name,
                "is_vision": False,
                "capabilities": capabilities,
            }
        )
    return entries


async def _audio_entries() -> List[Dict[str, Any]]:
    from core.inference.audio_cpp_catalog import audio_catalog_payload

    try:
        audio = await asyncio.to_thread(audio_catalog_payload)
    except Exception:
        logger.debug("workflow-builder: audio catalog failed", exc_info = True)
        return []
    entries: List[Dict[str, Any]] = []
    for row in audio.models:
        if not row.workflows:
            continue
        entries.append(
            {
                "id": row.id,
                "kind": "audio",
                "display_name": row.display_name,
                "is_vision": False,
                "capabilities": {"workflows": list(row.workflows), "task": row.task or ""},
            }
        )
    return entries
