# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

"""JSON-per-workflow persistence for the isolated workflow builder.

One file per workflow under ``account_path("workflows")`` so workflows survive
page refreshes and server restarts without touching any existing storage code.
"""

from __future__ import annotations

import asyncio
import re
from pathlib import Path
from typing import List

from fastapi import HTTPException

from .schemas import LastRunSummary, WorkflowRecord, WorkflowSummary, utc_now

_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_LOCK = asyncio.Lock()


def _workflows_dir() -> Path:
    from utils.paths.storage_roots import account_path, ensure_dir

    directory = account_path("workflows")
    ensure_dir(directory)
    return directory


def _validate(workflow_id: str) -> str:
    if not _ID_RE.match(workflow_id or ""):
        raise HTTPException(status_code = 404, detail = "Workflow not found")
    return workflow_id


def _path(workflow_id: str) -> Path:
    return _workflows_dir() / f"{workflow_id}.json"


def _write(record: WorkflowRecord) -> None:
    _path(record.id).write_text(record.model_dump_json(indent = 2))


def _read_or_404(workflow_id: str) -> WorkflowRecord:
    path = _path(workflow_id)
    if not path.is_file():
        raise HTTPException(status_code = 404, detail = "Workflow not found")
    try:
        return WorkflowRecord.model_validate_json(path.read_text())
    except Exception:
        raise HTTPException(status_code = 404, detail = "Workflow not found") from None


async def list_workflows() -> List[WorkflowSummary]:
    def read() -> List[WorkflowSummary]:
        directory = _workflows_dir()
        out: List[WorkflowSummary] = []
        for file in sorted(directory.glob("*.json"), key = lambda p: p.stat().st_mtime, reverse = True):
            try:
                record = WorkflowRecord.model_validate_json(file.read_text())
            except Exception:
                continue
            out.append(
                WorkflowSummary(
                    id = record.id,
                    name = record.name,
                    created_at = record.created_at,
                    updated_at = record.updated_at,
                    node_count = len(record.nodes),
                    node_types = sorted({node.type for node in record.nodes}),
                    last_run_status = record.last_run.status if record.last_run else None,
                )
            )
        return out

    return await asyncio.to_thread(read)


async def get_workflow(workflow_id: str) -> WorkflowRecord:
    _validate(workflow_id)
    return await asyncio.to_thread(_read_or_404, workflow_id)


async def create_workflow(name: str) -> WorkflowRecord:
    record = WorkflowRecord(name = (name or "").strip() or "Untitled workflow")
    async with _LOCK:
        await asyncio.to_thread(_write, record)
    return record


async def save_workflow(
    workflow_id: str,
    name,
    nodes,
    edges,
    viewport,
) -> WorkflowRecord:
    _validate(workflow_id)

    def write() -> WorkflowRecord:
        record = _read_or_404(workflow_id)
        if name is not None and name.strip():
            record.name = name.strip()
        record.nodes = nodes
        record.edges = edges
        record.viewport = viewport
        record.updated_at = utc_now()
        _write(record)
        return record

    async with _LOCK:
        return await asyncio.to_thread(write)


async def rename_workflow(workflow_id: str, name: str) -> WorkflowRecord:
    _validate(workflow_id)

    def write() -> WorkflowRecord:
        record = _read_or_404(workflow_id)
        record.name = name.strip()
        record.updated_at = utc_now()
        _write(record)
        return record

    async with _LOCK:
        return await asyncio.to_thread(write)


async def delete_workflows(ids: List[str]) -> List[str]:
    def remove() -> List[str]:
        removed: List[str] = []
        for workflow_id in ids:
            _validate(workflow_id)
            path = _path(workflow_id)
            if path.is_file():
                path.unlink()
                removed.append(workflow_id)
        return removed

    async with _LOCK:
        return await asyncio.to_thread(remove)


async def save_run_summary(workflow_id: str, summary: LastRunSummary) -> None:
    _validate(workflow_id)

    def write() -> None:
        record = _read_or_404(workflow_id)
        record.last_run = summary
        _write(record)

    async with _LOCK:
        await asyncio.to_thread(write)
