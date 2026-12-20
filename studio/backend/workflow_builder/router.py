# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

"""API routes for the isolated workflow builder, mounted at /api/workflows."""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse

from auth.authentication import get_current_subject

from . import agent as agent_mod
from . import catalog as catalog_mod
from . import engine, store
from .schemas import (
    AgentRequest,
    AgentResponse,
    CreateWorkflowRequest,
    DeleteWorkflowsRequest,
    RenameWorkflowRequest,
    RunWorkflowResponse,
    SaveWorkflowRequest,
    WorkflowRecord,
    WorkflowSummary,
)

logger = logging.getLogger(__name__)

router = APIRouter()

_TERMINAL_EVENTS = {"workflow_completed", "workflow_failed", "workflow_cancelled"}


# ---------------------------------------------------------------- collection


@router.get("", response_model = list)
async def list_workflows():
    return await store.list_workflows()


@router.post("", response_model = WorkflowRecord)
async def create_workflow(request: CreateWorkflowRequest):
    return await store.create_workflow(request.name)


@router.post("/delete")
async def delete_workflows(request: DeleteWorkflowsRequest):
    removed = await store.delete_workflows(request.ids)
    return {"deleted": removed}


@router.get("/catalog")
async def get_catalog(current_subject: str = Depends(get_current_subject)):
    return await catalog_mod.build_catalog(current_subject)


@router.post("/agent", response_model = AgentResponse)
async def run_agent(request: AgentRequest, current_subject: str = Depends(get_current_subject)):
    return await agent_mod.run_agent(request, current_subject)


@router.get("/outputs/{path:path}")
async def get_output(path: str):
    from utils.paths.storage_roots import account_path

    root = account_path("workflows/outputs")
    target = (root / path).resolve()
    if not str(target).startswith(str(root.resolve()) + "/") or not target.is_file():
        raise HTTPException(status_code = 404, detail = "Output not found")
    return FileResponse(target)


# ---------------------------------------------------------------- single workflow


@router.get("/{workflow_id}", response_model = WorkflowRecord)
async def get_workflow(workflow_id: str):
    return await store.get_workflow(workflow_id)


@router.put("/{workflow_id}", response_model = WorkflowRecord)
async def save_workflow(workflow_id: str, request: SaveWorkflowRequest):
    return await store.save_workflow(
        workflow_id, request.name, request.nodes, request.edges, request.viewport
    )


@router.patch("/{workflow_id}/rename", response_model = WorkflowRecord)
async def rename_workflow(workflow_id: str, request: RenameWorkflowRequest):
    return await store.rename_workflow(workflow_id, request.name)


@router.post("/{workflow_id}/run", response_model = RunWorkflowResponse)
async def run_workflow(
    workflow_id: str, current_subject: str = Depends(get_current_subject)
):
    record = await store.get_workflow(workflow_id)
    errors = _validate_runnable(record)
    if errors:
        raise HTTPException(status_code = 422, detail = "; ".join(errors))
    run_id = engine.start_run(workflow_id, record, current_subject)
    return RunWorkflowResponse(run_id = run_id)


def _validate_runnable(record) -> list[str]:
    """Reject runs that would fail halfway: every node needs a model and a prompt."""
    if not record.nodes:
        return ["Workflow has no nodes"]
    errors: list[str] = []
    for index, node in enumerate(record.nodes):
        label = f"{node.type} node #{index + 1}"
        if not node.data.model_id:
            errors.append(f"{label} has no model selected")
        prompt_handle = "text" if node.type == "audio" else "prompt"
        has_prompt = bool((node.data.prompt or "").strip()) or any(
            edge.target == node.id and edge.targetHandle == prompt_handle
            for edge in record.edges
        )
        if not has_prompt:
            errors.append(f"{label} has no prompt or script")
    return errors


@router.post("/{workflow_id}/cancel")
async def cancel_workflow(workflow_id: str):
    run = engine.get_run(_latest_run_id(workflow_id))
    if run is None:
        raise HTTPException(status_code = 404, detail = "No active run")
    cancelled = engine.cancel_run(run.run_id)
    return {"cancelled": cancelled}


def _latest_run_id(workflow_id: str) -> Optional[str]:
    for run_id, run in reversed(list(engine._RUNS.items())):
        if run.workflow_id == workflow_id and run.status == "running":
            return run_id
    return None


@router.get("/{workflow_id}/events")
async def workflow_events(
    workflow_id: str,
    run_id: str = Query(...),
    last_seq: int = Query(0, ge = 0),
):
    run = engine.get_run(run_id)
    if run is None or run.workflow_id != workflow_id:
        raise HTTPException(status_code = 404, detail = "Run not found")
    replay, queue = engine.subscribe(run_id, last_seq)

    async def stream():
        try:
            for event in replay:
                yield f"data: {event.model_dump_json()}\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout = 30)
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
                    continue
                yield f"data: {event.model_dump_json()}\n\n"
                if event.type in _TERMINAL_EVENTS:
                    break
        finally:
            engine.unsubscribe(run_id, queue)

    return StreamingResponse(
        stream(),
        media_type = "text/event-stream",
        headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
