// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** TypeScript mirrors of the backend `workflow_builder/schemas.py` models. */

import type { Edge, Node } from "@xyflow/react";

export type WorkflowNodeType = "language" | "image" | "video" | "audio";

export type NodeRunStatus =
  | "idle"
  | "queued"
  | "loading_model"
  | "running"
  | "completed"
  | "error";

export interface NodeRunState {
  status: NodeRunStatus;
  item: number | null;
  total: number | null;
  outputs: Record<string, unknown> | null;
  error: string | null;
  loading_model: string | null;
}

export interface WorkflowNodeData extends Record<string, unknown> {
  node_type: WorkflowNodeType;
  model_id: string | null;
  params: Record<string, unknown>;
  prompt: string;
  output_mode: "text" | "text_list";
  variations: number;
  run: NodeRunState;
  /** Frontend-only: which input ports this node currently exposes. */
  ports?: string[];
}

export type WorkflowFlowNode = Node<WorkflowNodeData, WorkflowNodeType>;
export type WorkflowFlowEdge = Edge;

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface LastRunSummary {
  run_id: string;
  status: "completed" | "failed" | "cancelled";
  started_at: string;
  finished_at: string;
  error: string | null;
}

export interface WorkflowRecord {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  nodes: WorkflowFlowNode[];
  edges: WorkflowFlowEdge[];
  viewport: Viewport;
  last_run: LastRunSummary | null;
}

export interface WorkflowSummary {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  node_count: number;
  node_types: string[];
  last_run_status: string | null;
}

export interface RunEvent {
  type: string;
  at: string;
  run_id: string;
  seq: number;
  node_id: string | null;
  edge_id: string | null;
  model: string | null;
  item: number | null;
  total: number | null;
  message: string | null;
  outputs: Record<string, unknown> | null;
}

export interface CatalogEntry {
  id: string;
  kind: "llm" | "image" | "video" | "audio";
  display_name: string;
  is_vision: boolean;
  capabilities: Record<string, unknown>;
}

export interface GraphPatch {
  op: "add_node" | "update_node" | "remove_node" | "connect_nodes" | "disconnect_edge";
  node_id?: string | null;
  node_type?: WorkflowNodeType | null;
  model_id?: string | null;
  params?: Record<string, unknown> | null;
  prompt?: string | null;
  position?: { x: number; y: number } | null;
  source?: string | null;
  source_handle?: string | null;
  target?: string | null;
  target_handle?: string | null;
  edge_id?: string | null;
}

export interface AgentResponse {
  summary: string;
  patches: GraphPatch[];
}

export const IDLE_RUN: NodeRunState = {
  status: "idle",
  item: null,
  total: null,
  outputs: null,
  error: null,
  loading_model: null,
};
