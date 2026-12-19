# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

"""Pydantic schemas for the isolated workflow builder API."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field

NodeType = Literal["language", "image", "video", "audio"]
NodeRunStatus = Literal["idle", "queued", "loading_model", "running", "completed", "error"]


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return uuid.uuid4().hex


class Viewport(BaseModel):
    x: float = 0.0
    y: float = 0.0
    zoom: float = 1.0


class NodeRunState(BaseModel):
    """Per-node execution state mirrored to the frontend through run events."""

    status: NodeRunStatus = "idle"
    item: Optional[int] = None
    total: Optional[int] = None
    outputs: Optional[Dict[str, Any]] = None
    error: Optional[str] = None
    loading_model: Optional[str] = None


class WorkflowNodeData(BaseModel):
    node_type: NodeType
    model_id: Optional[str] = None
    params: Dict[str, Any] = Field(default_factory=dict)
    prompt: str = ""
    output_mode: Literal["text", "text_list"] = "text"
    variations: int = Field(4, ge = 1, le = 20)
    run: NodeRunState = Field(default_factory=NodeRunState)


class WorkflowNode(BaseModel):
    id: str
    type: NodeType
    position: Dict[str, float] = Field(default_factory=lambda: {"x": 0.0, "y": 0.0})
    data: WorkflowNodeData


class WorkflowEdge(BaseModel):
    id: str
    source: str
    sourceHandle: Optional[str] = None
    target: str
    targetHandle: Optional[str] = None


class LastRunSummary(BaseModel):
    run_id: str
    status: Literal["completed", "failed", "cancelled"]
    started_at: str
    finished_at: str
    error: Optional[str] = None


class WorkflowRecord(BaseModel):
    id: str = Field(default_factory=new_id)
    name: str = "Untitled workflow"
    created_at: str = Field(default_factory=utc_now)
    updated_at: str = Field(default_factory=utc_now)
    nodes: List[WorkflowNode] = Field(default_factory=list)
    edges: List[WorkflowEdge] = Field(default_factory=list)
    viewport: Viewport = Field(default_factory=Viewport)
    last_run: Optional[LastRunSummary] = None


class WorkflowSummary(BaseModel):
    id: str
    name: str
    created_at: str
    updated_at: str
    node_count: int
    node_types: List[str] = Field(default_factory=list)
    last_run_status: Optional[str] = None


class RunEvent(BaseModel):
    """One streamed execution lifecycle event."""

    type: str
    at: str = Field(default_factory=utc_now)
    run_id: str = ""
    seq: int = 0
    node_id: Optional[str] = None
    edge_id: Optional[str] = None
    model: Optional[str] = None
    item: Optional[int] = None
    total: Optional[int] = None
    message: Optional[str] = None
    outputs: Optional[Dict[str, Any]] = None


class RunWorkflowResponse(BaseModel):
    run_id: str
    status: str = "running"


class CreateWorkflowRequest(BaseModel):
    name: str = "Untitled workflow"


class RenameWorkflowRequest(BaseModel):
    name: str = Field(..., min_length = 1, max_length = 200)


class DeleteWorkflowsRequest(BaseModel):
    ids: List[str] = Field(..., min_length = 1)


class SaveWorkflowRequest(BaseModel):
    name: Optional[str] = None
    nodes: List[WorkflowNode] = Field(default_factory=list)
    edges: List[WorkflowEdge] = Field(default_factory=list)
    viewport: Viewport = Field(default_factory=Viewport)


class GraphPatch(BaseModel):
    """One graph mutation the Workflow Copilot Agent asks the frontend to apply."""

    op: Literal["add_node", "update_node", "remove_node", "connect_nodes", "disconnect_edge"]
    node_id: Optional[str] = None
    node_type: Optional[NodeType] = None
    model_id: Optional[str] = None
    params: Optional[Dict[str, Any]] = None
    prompt: Optional[str] = None
    position: Optional[Dict[str, float]] = None
    source: Optional[str] = None
    source_handle: Optional[str] = None
    target: Optional[str] = None
    target_handle: Optional[str] = None
    edge_id: Optional[str] = None


class AgentRequest(BaseModel):
    workflow_id: str
    message: str = Field(..., min_length = 1)
    model_id: str = Field(..., min_length = 1)
    nodes: List[WorkflowNode] = Field(default_factory=list)
    edges: List[WorkflowEdge] = Field(default_factory=list)
    viewport: Viewport = Field(default_factory=Viewport)


class AgentResponse(BaseModel):
    summary: str = ""
    patches: List[GraphPatch] = Field(default_factory=list)
