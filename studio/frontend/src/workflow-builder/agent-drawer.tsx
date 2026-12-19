// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** Collapsible right-hand Workflow Copilot chat drawer. */

import { ArrowUpIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

import { runAgent } from "./api";
import { ModelSelect } from "./nodes/shared";
import type {
  CatalogEntry,
  GraphPatch,
  Viewport,
  WorkflowFlowEdge,
  WorkflowFlowNode,
} from "./types";

interface ChatMessage {
  role: "user" | "agent";
  text: string;
}

export function AgentDrawer({
  workflowId,
  catalog,
  nodes,
  edges,
  viewport,
  isExecuting,
  onApplyPatches,
}: {
  workflowId: string;
  catalog: CatalogEntry[];
  nodes: WorkflowFlowNode[];
  edges: WorkflowFlowEdge[];
  viewport: Viewport;
  isExecuting: boolean;
  onApplyPatches: (patches: GraphPatch[]) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [modelId, setModelId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!modelId) {
      const first = catalog.find((entry) => entry.kind === "llm");
      if (first) setModelId(first.id);
    }
  }, [catalog, modelId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, busy]);

  const send = useCallback(async () => {
    const message = input.trim();
    if (!message || busy || isExecuting || !modelId) return;
    setInput("");
    setMessages((current) => [...current, { role: "user", text: message }]);
    setBusy(true);
    try {
      const response = await runAgent({
        workflow_id: workflowId,
        message,
        model_id: modelId,
        nodes,
        edges,
        viewport,
      });
      onApplyPatches(response.patches);
      setMessages((current) => [
        ...current,
        { role: "agent", text: response.summary || "Done." },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        { role: "agent", text: `Agent failed: ${String(error)}` },
      ]);
    } finally {
      setBusy(false);
    }
  }, [busy, edges, input, isExecuting, modelId, nodes, onApplyPatches, viewport, workflowId]);

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l border-border bg-card">
      <div className="border-b border-border px-3 py-2">
        <h2 className="text-xs font-semibold">Workflow Agent</h2>
        <div className="mt-2">
          <ModelSelect
            catalog={catalog}
            kind="llm"
            value={modelId}
            onChange={setModelId}
            placeholder="Chat model…"
            disabled={isExecuting}
          />
        </div>
      </div>
      <div ref={scrollRef} className="nowheel flex-1 space-y-2 overflow-y-auto px-3 py-2">
        {messages.length === 0 && (
          <p className="text-[11px] text-muted-foreground">
            Ask the agent to build or modify this workflow (e.g. “add an image node with a
            flux model and connect it to a video node”).
          </p>
        )}
        {messages.map((message, index) => (
          <div
            key={index}
            className={cn(
              "max-w-[90%] rounded-lg px-2.5 py-1.5 text-[12px] whitespace-pre-wrap",
              message.role === "user"
                ? "ml-auto bg-primary text-primary-foreground"
                : "bg-muted text-foreground",
            )}
          >
            {message.text}
          </div>
        ))}
        {busy && (
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Spinner className="size-3.5" label="Agent thinking" /> Thinking…
          </div>
        )}
      </div>
      {isExecuting && (
        <p className="border-t border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-[11px] text-amber-600 dark:text-amber-300">
          Agent disabled while workflow is running to prevent graph conflicts and VRAM
          contention.
        </p>
      )}
      <div className="flex items-center gap-2 border-t border-border p-2">
        <textarea
          className="nodrag nowheel min-h-9 flex-1 resize-none rounded-md border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
          rows={2}
          value={input}
          disabled={isExecuting || busy}
          placeholder={isExecuting ? "Agent locked during run…" : "Describe a change…"}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <Button
          size="icon"
          className="size-9 shrink-0"
          disabled={isExecuting || busy || input.trim().length === 0 || !modelId}
          onClick={() => void send()}
        >
          <ArrowUpIcon className="size-4" />
        </Button>
      </div>
    </aside>
  );
}
