// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** API client for the isolated workflow builder backend (`/api/workflows`). */

import { authFetch } from "@/features/auth/api";

import type {
  AgentResponse,
  CatalogEntry,
  GraphPatch,
  RunEvent,
  Viewport,
  WorkflowFlowEdge,
  WorkflowFlowNode,
  WorkflowRecord,
  WorkflowSummary,
} from "./types";

async function jsonOrThrow<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = (await response.json()) as { detail?: string };
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      // keep statusText
    }
    throw new Error(detail || `Request failed (${response.status})`);
  }
  return (await response.json()) as T;
}

export async function listWorkflows(): Promise<WorkflowSummary[]> {
  const response = await authFetch("/api/workflows");
  return jsonOrThrow<WorkflowSummary[]>(response);
}

export async function getWorkflow(id: string): Promise<WorkflowRecord> {
  const response = await authFetch(`/api/workflows/${id}`);
  return jsonOrThrow<WorkflowRecord>(response);
}

export async function createWorkflow(name: string): Promise<WorkflowRecord> {
  const response = await authFetch("/api/workflows", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return jsonOrThrow<WorkflowRecord>(response);
}

export async function saveWorkflow(
  id: string,
  payload: {
    name?: string;
    nodes: WorkflowFlowNode[];
    edges: WorkflowFlowEdge[];
    viewport: Viewport;
  },
): Promise<WorkflowRecord> {
  const response = await authFetch(`/api/workflows/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return jsonOrThrow<WorkflowRecord>(response);
}

export async function renameWorkflow(id: string, name: string): Promise<WorkflowRecord> {
  const response = await authFetch(`/api/workflows/${id}/rename`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return jsonOrThrow<WorkflowRecord>(response);
}

export async function deleteWorkflows(ids: string[]): Promise<void> {
  const response = await authFetch("/api/workflows/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  await jsonOrThrow<unknown>(response);
}

export async function getCatalog(): Promise<CatalogEntry[]> {
  const response = await authFetch("/api/workflows/catalog");
  return jsonOrThrow<CatalogEntry[]>(response);
}

/** Upload files to the library and return their `upload:<id>` handles. */
export async function uploadFiles(files: File[]): Promise<string[]> {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  const response = await authFetch("/api/library/uploads", { method: "POST", body: form });
  const body = await jsonOrThrow<{ ids: string[] }>(response);
  return body.ids;
}

export async function runWorkflow(id: string): Promise<string> {
  const response = await authFetch(`/api/workflows/${id}/run`, { method: "POST" });
  const body = await jsonOrThrow<{ run_id: string }>(response);
  return body.run_id;
}

export async function cancelWorkflow(id: string): Promise<void> {
  const response = await authFetch(`/api/workflows/${id}/cancel`, { method: "POST" });
  await jsonOrThrow<unknown>(response);
}

export async function runAgent(payload: {
  workflow_id: string;
  message: string;
  model_id: string;
  nodes: WorkflowFlowNode[];
  edges: WorkflowFlowEdge[];
  viewport: Viewport;
}): Promise<AgentResponse> {
  const response = await authFetch("/api/workflows/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return jsonOrThrow<AgentResponse>(response);
}

/** Fetch an authenticated backend media URL and return an object URL. */
export async function fetchObjectUrl(url: string): Promise<string> {
  const response = await authFetch(url);
  if (!response.ok) throw new Error(`Failed to load ${url}`);
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

/**
 * Stream run events over SSE. EventSource cannot send auth headers, so this
 * reads the fetch body manually and parses `data:` frames.
 */
export function subscribeRunEvents(
  workflowId: string,
  runId: string,
  onEvent: (event: RunEvent) => void,
  lastSeq = 0,
): () => void {
  const controller = new AbortController();
  const url = `/api/workflows/${workflowId}/events?run_id=${encodeURIComponent(runId)}&last_seq=${lastSeq}`;
  void (async () => {
    try {
      const response = await authFetch(url, { signal: controller.signal });
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          for (const line of frame.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            try {
              onEvent(JSON.parse(line.slice(6)) as RunEvent);
            } catch {
              // ignore malformed frames
            }
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // aborted or transport failure: the run hook treats it as end-of-stream
    }
  })();
  return () => controller.abort();
}

export type { GraphPatch };
