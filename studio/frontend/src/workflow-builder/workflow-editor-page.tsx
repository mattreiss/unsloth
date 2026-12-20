// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** React Flow canvas editor for a single workflow. */

import {
  Background,
  BackgroundVariant,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type EdgeChange,
  type FinalConnectionState,
  type OnConnectStartParams,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

import { AgentDrawer } from "./agent-drawer";
import { getCatalog, getWorkflow, saveWorkflow } from "./api";
import {
  NODE_TYPE_META,
  OUTPUT_HANDLES,
  allPossiblePorts,
  canConnect,
  compatibleNodeTypes,
  inputPortsFor,
  kindsCompatible,
  nodeAcceptsKind,
  outputPortKind,
  type PortKind,
} from "./nodes/shared";
import { NodeContext } from "./nodes/node-context";
import { LanguageNode } from "./nodes/language-node";
import { ImageNode } from "./nodes/image-node";
import { VideoNode } from "./nodes/video-node";
import { AudioNode } from "./nodes/audio-node";
import { useWorkflowRun } from "./use-workflow-run";
import {
  IDLE_RUN,
  type CatalogEntry,
  type GraphPatch,
  type Viewport,
  type WorkflowFlowEdge,
  type WorkflowFlowNode,
  type WorkflowNodeData,
  type WorkflowNodeType,
} from "./types";

const NODE_TYPES = {
  language: LanguageNode,
  image: ImageNode,
  video: VideoNode,
  audio: AudioNode,
};

function defaultData(nodeType: WorkflowNodeType): WorkflowNodeData {
  return {
    node_type: nodeType,
    model_id: null,
    params: {},
    prompt: "",
    output_mode: "text",
    variations: 4,
    run: { ...IDLE_RUN },
  };
}

let nodeCounter = 0;
function newNodeId(): string {
  nodeCounter += 1;
  return `n${Date.now().toString(36)}${nodeCounter}`;
}

/** Catalog kind for each node type (language nodes use the "llm" catalog). */
const CATALOG_KIND: Record<WorkflowNodeType, CatalogEntry["kind"]> = {
  language: "llm",
  image: "image",
  video: "video",
  audio: "audio",
};

function capsFor(
  catalog: CatalogEntry[],
  node: WorkflowFlowNode,
): Record<string, unknown> {
  if (!node.data.model_id) return {};
  const entry = catalog.find(
    (item) => item.kind === CATALOG_KIND[node.type] && item.id === node.data.model_id,
  );
  return (entry?.capabilities ?? {}) as Record<string, unknown>;
}

/** Input handle that carries each node type's primary text. */
const PROMPT_HANDLE: Record<WorkflowNodeType, string> = {
  language: "prompt",
  image: "prompt",
  video: "prompt",
  audio: "text",
};

/** Pre-flight checks so an invalid graph never starts a half-finished run. */
function validateWorkflow(nodes: WorkflowFlowNode[], edges: WorkflowFlowEdge[]): string[] {
  if (nodes.length === 0) return ["Add at least one node before running."];
  const errors: string[] = [];
  nodes.forEach((node, index) => {
    const label = `${NODE_TYPE_META[node.type].label} #${index + 1}`;
    if (!node.data.model_id) {
      errors.push(`${label} has no model selected — pick one before running.`);
    }
    const hasPromptInput = edges.some(
      (edge) => edge.target === node.id && edge.targetHandle === PROMPT_HANDLE[node.type],
    );
    // Convert / Separate / Transcribe take audio only, no text.
    const textFreeAudio =
      node.type === "audio" &&
      ["convert", "separate", "transcribe"].includes(node.data.params?.workflow as string);
    if (!textFreeAudio && !node.data.prompt?.trim() && !hasPromptInput) {
      errors.push(
        `${label} has no prompt — type one, or connect a Text output to its prompt port.`,
      );
    }
  });
  return errors;
}

export function WorkflowEditorPage({ workflowId }: { workflowId: string }) {
  return (
    <ReactFlowProvider>
      <WorkflowEditor workflowId={workflowId} />
    </ReactFlowProvider>
  );
}

function WorkflowEditor({ workflowId }: { workflowId: string }) {
  const navigate = useNavigate();
  const [name, setName] = useState("Workflow");
  const [nodes, setNodes] = useState<WorkflowFlowNode[]>([]);
  const [edges, setEdges] = useState<WorkflowFlowEdge[]>([]);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [connectDrag, setConnectDrag] = useState<{
    kind: PortKind;
    nodeId: string;
    handleId: string;
    direction: "source" | "target";
  } | null>(null);
  const connectDragRef = useRef<typeof connectDrag>(null);
  const [quickAdd, setQuickAdd] = useState<{
    x: number;
    y: number;
    kind: PortKind;
    nodeId: string;
    handleId: string;
    direction: "source" | "target";
  } | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const { screenToFlowPosition } = useReactFlow();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [record, catalogEntries] = await Promise.all([
          getWorkflow(workflowId),
          getCatalog(),
        ]);
        if (cancelled) return;
        setName(record.name);
        setNodes(record.nodes);
        setEdges(record.edges);
        setViewport(record.viewport);
        setCatalog(catalogEntries);
        setLoaded(true);
      } catch (error) {
        if (!cancelled) setLoadError(String(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workflowId]);

  const run = useWorkflowRun(workflowId, setNodes, () => {
    setSaveState("idle");
  });

  const updateNodeData = useCallback(
    (nodeId: string, patch: Partial<WorkflowNodeData>) => {
      setNodes((current) =>
        current.map((node) =>
          node.id === nodeId ? { ...node, data: { ...node.data, ...patch } } : node,
        ),
      );
    },
    [],
  );

  // While a connection drag is in flight, highlight nodes that can complete it.
  const highlightedIds = useMemo(() => {
    const ids = new Set<string>();
    if (!connectDrag) return ids;
    for (const node of nodes) {
      if (node.id === connectDrag.nodeId) continue;
      if (connectDrag.direction === "source") {
        if (nodeAcceptsKind(node.type, capsFor(catalog, node), connectDrag.kind)) {
          ids.add(node.id);
        }
      } else if (
        OUTPUT_HANDLES[node.type].some((port) => kindsCompatible(port.kind, connectDrag.kind))
      ) {
        ids.add(node.id);
      }
    }
    return ids;
  }, [catalog, connectDrag, nodes]);

  const nodeContext = useMemo(
    () => ({ catalog, updateNodeData, highlightedIds }),
    [catalog, updateNodeData, highlightedIds],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<WorkflowFlowNode>[]) =>
      setNodes((current) => applyNodeChanges<WorkflowFlowNode>(changes, current)),
    [],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => setEdges((current) => applyEdgeChanges(changes, current)),
    [],
  );
  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      if (!canConnect(connection.sourceHandle, connection.targetHandle)) return;
      setEdges((current) => [
        ...current,
        {
          id: `e${Date.now().toString(36)}${current.length}`,
          source: connection.source,
          target: connection.target,
          sourceHandle: connection.sourceHandle,
          targetHandle: connection.targetHandle,
          type: "smoothstep",
        },
      ]);
    },
    [],
  );

  const onConnectStart = useCallback(
    (_event: MouseEvent | TouchEvent, params: OnConnectStartParams) => {
      setQuickAdd(null);
      if (!params.nodeId || !params.handleId || !params.handleType) {
        connectDragRef.current = null;
        setConnectDrag(null);
        return;
      }
      const node = nodes.find((item) => item.id === params.nodeId);
      if (!node) return;
      let kind: PortKind | null = null;
      if (params.handleType === "source") {
        kind = outputPortKind(node.type, params.handleId);
      } else {
        kind =
          inputPortsFor(
            node.type,
            capsFor(catalog, node),
            undefined,
            node.data.params?.workflow as string | undefined,
          ).find(
            (port) => port.id === params.handleId,
          )?.kind ?? null;
      }
      const drag = kind
        ? {
            kind,
            nodeId: node.id,
            handleId: params.handleId,
            direction: params.handleType as "source" | "target",
          }
        : null;
      connectDragRef.current = drag;
      setConnectDrag(drag);
    },
    [catalog, nodes],
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
      const drag = connectDragRef.current;
      connectDragRef.current = null;
      setConnectDrag(null);
      if (!drag) return;
      if (connectionState.to !== null) return;
      const target = event.target as Element | null;
      if (!target?.closest(".react-flow__pane")) return;
      const point = "changedTouches" in event ? event.changedTouches[0] : event;
      setQuickAdd({
        x: point.clientX,
        y: point.clientY,
        kind: drag.kind,
        nodeId: drag.nodeId,
        handleId: drag.handleId,
        direction: drag.direction,
      });
    },
    [],
  );

  const addNode = useCallback(
    (nodeType: WorkflowNodeType, position?: { x: number; y: number }) => {
      const id = newNodeId();
      setNodes((current) => [
        ...current,
        {
          id,
          type: nodeType,
          position: position ?? { x: 80 + current.length * 40, y: 80 + current.length * 40 },
          data: defaultData(nodeType),
        },
      ]);
      return id;
    },
    [],
  );

  /** Add a node from the quick-add menu and wire it to the dragged port. */
  const quickAddNode = (nodeType: WorkflowNodeType, menu: NonNullable<typeof quickAdd>) => {
    const id = addNode(nodeType, screenToFlowPosition({ x: menu.x, y: menu.y }));
    let source: string | null = null;
    let sourceHandle: string | null = null;
    let target: string | null = null;
    let targetHandle: string | null = null;
    if (menu.direction === "source") {
      // Search every port the new node can expose (video frames/references,
      // audio workflows); useDynamicPorts prunes if a later model excludes it.
      const ports = allPossiblePorts(nodeType);
      const port =
        ports.find((item) => item.kind === menu.kind) ??
        ports.find((item) => kindsCompatible(menu.kind, item.kind));
      if (port) {
        source = menu.nodeId;
        sourceHandle = menu.handleId;
        target = id;
        targetHandle = port.id;
      }
    } else {
      const port = OUTPUT_HANDLES[nodeType].find((item) =>
        kindsCompatible(item.kind, menu.kind),
      );
      if (port) {
        source = id;
        sourceHandle = port.id;
        target = menu.nodeId;
        targetHandle = menu.handleId;
      }
    }
    if (source && target && sourceHandle && targetHandle && canConnect(sourceHandle, targetHandle)) {
      setEdges((current) => [
        ...current,
        {
          id: `e${Date.now().toString(36)}${current.length}`,
          source,
          target,
          sourceHandle,
          targetHandle,
          type: "smoothstep",
        },
      ]);
    }
    setQuickAdd(null);
  };

  const handleRun = () => {
    const errors = validateWorkflow(nodes, edges);
    if (errors.length > 0) {
      setValidationErrors(errors);
      return;
    }
    setValidationErrors([]);
    void run.start();
  };

  useEffect(() => {
    setValidationErrors([]);
  }, [edges, nodes]);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const nodeType = event.dataTransfer.getData("application/workflow-node") as WorkflowNodeType;
      if (!nodeType || !(nodeType in NODE_TYPES)) return;
      addNode(nodeType, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
    },
    [addNode, screenToFlowPosition],
  );

  const save = useCallback(async () => {
    setSaveState("saving");
    try {
      await saveWorkflow(workflowId, { name, nodes, edges, viewport });
      setSaveState("saved");
      window.setTimeout(() => setSaveState("idle"), 1500);
    } catch {
      setSaveState("error");
    }
  }, [edges, name, nodes, viewport, workflowId]);

  const applyPatches = useCallback(
    (patches: GraphPatch[]) => {
      for (const patch of patches) {
        if (patch.op === "add_node" && patch.node_type) {
          const nodeType = patch.node_type;
          const id = patch.node_id ?? newNodeId();
          setNodes((current) => [
            ...current,
            {
              id,
              type: nodeType,
              position: patch.position ?? { x: 120, y: 120 },
              data: {
                ...defaultData(nodeType),
                model_id: patch.model_id ?? null,
                params: patch.params ?? {},
                prompt: patch.prompt ?? "",
              },
            },
          ]);
        } else if (patch.op === "update_node" && patch.node_id) {
          const nodeId = patch.node_id;
          setNodes((current) =>
            current.map((node) =>
              node.id === nodeId
                ? {
                    ...node,
                    data: {
                      ...node.data,
                      model_id: patch.model_id ?? node.data.model_id,
                      prompt: patch.prompt ?? node.data.prompt,
                      params: { ...(node.data.params ?? {}), ...(patch.params ?? {}) },
                    },
                  }
                : node,
            ),
          );
        } else if (patch.op === "remove_node" && patch.node_id) {
          const nodeId = patch.node_id;
          setNodes((current) => current.filter((node) => node.id !== nodeId));
          setEdges((current) =>
            current.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
          );
        } else if (
          patch.op === "connect_nodes" &&
          patch.source &&
          patch.target &&
          canConnect(patch.source_handle ?? null, patch.target_handle ?? null)
        ) {
          const source = patch.source;
          const target = patch.target;
          setEdges((current) => {
            const exists = current.some(
              (edge) =>
                edge.source === source &&
                edge.target === target &&
                edge.sourceHandle === (patch.source_handle ?? null) &&
                edge.targetHandle === (patch.target_handle ?? null),
            );
            if (exists) return current;
            return [
              ...current,
              {
                id: `e${Date.now().toString(36)}${current.length}`,
                source,
                target,
                sourceHandle: patch.source_handle ?? null,
                targetHandle: patch.target_handle ?? null,
                type: "smoothstep",
              },
            ];
          });
        } else if (patch.op === "disconnect_edge" && patch.edge_id) {
          const edgeId = patch.edge_id;
          setEdges((current) => current.filter((edge) => edge.id !== edgeId));
        }
      }
    },
    [],
  );

  const runningCount = useMemo(
    () =>
      nodes.filter((node) =>
        ["queued", "loading_model", "running"].includes(node.data.run.status),
      ).length,
    [nodes],
  );

  // Edges light up while data flows from a completed upstream node into a
  // node that is currently loading its model or running.
  const animatedEdges = useMemo(() => {
    const statusById = new Map(nodes.map((node) => [node.id, node.data.run.status]));
    return edges.map((edge) => {
      const sourceDone = statusById.get(edge.source) === "completed";
      const targetActive =
        statusById.get(edge.target) === "running" ||
        statusById.get(edge.target) === "loading_model";
      const active = sourceDone && targetActive;
      if (active === Boolean(edge.animated)) return edge;
      return {
        ...edge,
        animated: active,
        style: active ? { stroke: "var(--primary)", strokeWidth: 2 } : undefined,
      };
    });
  }, [edges, nodes]);

  if (loadError) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Failed to load workflow: {loadError}
      </div>
    );
  }
  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-4" /> Loading workflow…
      </div>
    );
  }

  return (
    <NodeContext.Provider value={nodeContext}>
      <div className="flex h-full w-full">
        <div className="relative min-w-0 flex-1">
          <ReactFlow<WorkflowFlowNode, WorkflowFlowEdge>
            nodes={nodes}
            edges={animatedEdges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onConnectStart={onConnectStart}
            onConnectEnd={onConnectEnd}
            onPaneClick={() => setQuickAdd(null)}
            onDrop={onDrop}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onMoveEnd={(_, viewportState) =>
              setViewport({
                x: viewportState.x,
                y: viewportState.y,
                zoom: viewportState.zoom,
              })
            }
            defaultViewport={viewport}
            fitView
            className="h-full w-full"
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
            <Panel position="top-left" className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void navigate({ to: "/workflows" })}
              >
                ← Workflows
              </Button>
              <input
                className="h-8 w-44 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <Button size="sm" variant="outline" onClick={() => void save()} disabled={saveState === "saving"}>
                {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved ✓" : "Save"}
              </Button>
              <Button size="sm" onClick={handleRun} disabled={run.isExecuting}>
                Run
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void run.cancel()}
                disabled={!run.isExecuting}
              >
                Stop
              </Button>
              {run.isExecuting && (
                <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Spinner className="size-3" /> {runningCount} active
                </span>
              )}
              <Button
                size="sm"
                variant={agentOpen ? "secondary" : "outline"}
                onClick={() => setAgentOpen((open) => !open)}
              >
                Agent
              </Button>
            </Panel>
            <Panel position="bottom-left" className="flex gap-1.5">
              {(Object.keys(NODE_TYPES) as WorkflowNodeType[]).map((nodeType) => (
                <button
                  key={nodeType}
                  type="button"
                  draggable
                  onDragStart={(event) =>
                    event.dataTransfer.setData("application/workflow-node", nodeType)
                  }
                  onClick={() => addNode(nodeType)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium shadow-sm hover:bg-accent",
                  )}
                >
                  <HugeiconsIcon
                    icon={NODE_TYPE_META[nodeType].icon}
                    className={cn("size-3.5", NODE_TYPE_META[nodeType].accent)}
                  />
                  {NODE_TYPE_META[nodeType].label}
                  <HugeiconsIcon icon={PlusSignIcon} className="size-3 opacity-60" />
                </button>
              ))}
            </Panel>
            {(validationErrors.length > 0 || run.runError) && (
              <Panel position="top-center" className="w-96 max-w-[calc(100vw-2rem)]">
                <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-xs shadow-lg">
                  <p className="font-semibold text-destructive">
                    {validationErrors.length > 0
                      ? "Fix these before running"
                      : "Run failed to start"}
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {validationErrors.map((error) => (
                      <li key={error}>{error}</li>
                    ))}
                    {run.runError && <li>{run.runError}</li>}
                  </ul>
                  <button
                    type="button"
                    className="mt-2 text-destructive underline underline-offset-2"
                    onClick={() => {
                      setValidationErrors([]);
                      run.clearRunError();
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              </Panel>
            )}
          </ReactFlow>
        </div>
        {quickAdd && (
          <>
            <button
              type="button"
              className="fixed inset-0 z-40 cursor-default"
              aria-label="Close"
              onClick={() => setQuickAdd(null)}
            />
            <div
              className="fixed z-50 w-48 rounded-lg border border-border bg-card p-1 shadow-lg"
              style={{ left: quickAdd.x, top: quickAdd.y }}
            >
              <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {quickAdd.direction === "source" ? "Add node for" : "Connect from"}{" "}
                {quickAdd.kind}
              </p>
              {(quickAdd.direction === "source"
                ? compatibleNodeTypes(quickAdd.kind)
                : (Object.keys(NODE_TYPES) as WorkflowNodeType[]).filter((nodeType) =>
                    OUTPUT_HANDLES[nodeType].some((port) =>
                      kindsCompatible(port.kind, quickAdd.kind),
                    ),
                  )
              ).map((nodeType) => (
                <button
                  key={nodeType}
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent"
                  onClick={() => {
                    quickAddNode(nodeType, quickAdd);
                  }}
                >
                  <HugeiconsIcon
                    icon={NODE_TYPE_META[nodeType].icon}
                    className={cn("size-3.5", NODE_TYPE_META[nodeType].accent)}
                  />
                  {NODE_TYPE_META[nodeType].label}
                </button>
              ))}
            </div>
          </>
        )}
        {agentOpen && (
          <AgentDrawer
            workflowId={workflowId}
            catalog={catalog}
            nodes={nodes}
            edges={edges}
            viewport={viewport}
            isExecuting={run.isExecuting}
            onApplyPatches={applyPatches}
          />
        )}
      </div>
    </NodeContext.Provider>
  );
}
