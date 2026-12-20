// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/**
 * Owns the live run lifecycle: starts a run, subscribes to the SSE event
 * stream, and folds run events into per-node run state for the canvas.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { cancelWorkflow, runWorkflow, subscribeRunEvents } from "./api";
import { IDLE_RUN, type NodeRunState, type RunEvent, type WorkflowFlowNode } from "./types";

export interface WorkflowRunController {
  isExecuting: boolean;
  runId: string | null;
  /** Terminal failure message (start rejected or `workflow_failed` event). */
  runError: string | null;
  clearRunError: () => void;
  start: () => Promise<void>;
  cancel: () => Promise<void>;
  /** Fold an event into the node list (used by the editor's event handler). */
  applyEvent: (nodes: WorkflowFlowNode[], event: RunEvent) => WorkflowFlowNode[];
}

function patchNode(
  nodes: WorkflowFlowNode[],
  nodeId: string,
  patch: Partial<NodeRunState>,
): WorkflowFlowNode[] {
  return nodes.map((node) =>
    node.id === nodeId
      ? { ...node, data: { ...node.data, run: { ...node.data.run, ...patch } } }
      : node,
  );
}

export function useWorkflowRun(
  workflowId: string,
  setNodes: React.Dispatch<React.SetStateAction<WorkflowFlowNode[]>>,
  onFinish?: () => void,
): WorkflowRunController {
  const [isExecuting, setIsExecuting] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const finishRef = useRef(onFinish);
  finishRef.current = onFinish;

  const applyEvent = useCallback(
    (nodes: WorkflowFlowNode[], event: RunEvent): WorkflowFlowNode[] => {
      switch (event.type) {
        case "workflow_started":
          return nodes.map((node) => ({
            ...node,
            data: { ...node.data, run: { ...IDLE_RUN, status: "queued" } },
          }));
        case "model_loading":
          return event.node_id
            ? patchNode(nodes, event.node_id, {
                status: "loading_model",
                loading_model: event.model,
              })
            : nodes;
        case "node_started":
          return event.node_id
            ? patchNode(nodes, event.node_id, {
                status: "running",
                item: 0,
                total: event.total,
                error: null,
              })
            : nodes;
        case "node_item_progress":
          return event.node_id
            ? patchNode(nodes, event.node_id, { item: event.item, total: event.total })
            : nodes;
        case "node_completed":
          return event.node_id
            ? patchNode(nodes, event.node_id, {
                status: "completed",
                outputs: event.outputs,
                item: null,
                total: null,
              })
            : nodes;
        case "node_failed":
          return event.node_id
            ? patchNode(nodes, event.node_id, { status: "error", error: event.message })
            : nodes;
        case "workflow_completed":
        case "workflow_failed":
        case "workflow_cancelled":
          return nodes.map((node) =>
            node.data.run.status === "queued" || node.data.run.status === "running"
              ? {
                  ...node,
                  data: {
                    ...node.data,
                    run: {
                      ...node.data.run,
                      status:
                        event.type === "workflow_cancelled" && node.data.run.status === "running"
                          ? "idle"
                          : node.data.run.status,
                      item: null,
                      total: null,
                    },
                  },
                }
              : node,
          );
        default:
          return nodes;
      }
    },
    [],
  );

  const start = useCallback(async () => {
    if (isExecuting) return;
    setRunError(null);
    unsubscribeRef.current?.();
    try {
      const nextRunId = await runWorkflow(workflowId);
      setRunId(nextRunId);
      setIsExecuting(true);
      unsubscribeRef.current = subscribeRunEvents(workflowId, nextRunId, (event) => {
        setNodes((current) => applyEvent(current, event));
        if (event.type === "workflow_failed" && event.message) {
          setRunError(event.message);
        }
        if (
          event.type === "workflow_completed" ||
          event.type === "workflow_failed" ||
          event.type === "workflow_cancelled"
        ) {
          unsubscribeRef.current?.();
          unsubscribeRef.current = null;
          setIsExecuting(false);
          finishRef.current?.();
        }
      });
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Failed to start the run");
    }
  }, [applyEvent, isExecuting, setNodes, workflowId]);

  const cancel = useCallback(async () => {
    if (!isExecuting) return;
    await cancelWorkflow(workflowId);
  }, [isExecuting, workflowId]);

  useEffect(
    () => () => {
      unsubscribeRef.current?.();
    },
    [],
  );

  return {
    isExecuting,
    runId,
    runError,
    clearRunError: () => setRunError(null),
    start,
    cancel,
    applyEvent,
  };
}
