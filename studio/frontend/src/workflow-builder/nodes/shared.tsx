// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** Shared building blocks for the workflow builder's custom React Flow nodes. */

import {
  ArrowRight01Icon,
  ArrowRight02Icon,
  Cancel01Icon,
  AiSpeechIcon,
  FlimSlateIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Handle, Position } from "@xyflow/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Spinner } from "@/components/ui/spinner";
import { ModelSelector } from "@/features/model-picker/components/model-selector";
import { VIDEO_GEN_TASKS } from "@/features/model-picker/components/model-selector/pickers";
import { cn } from "@/lib/utils";

import { fetchObjectUrl, uploadFiles } from "../api";
import type {
  CatalogEntry,
  NodeRunStatus,
  WorkflowNodeData,
  WorkflowNodeType,
} from "../types";

// ---------------------------------------------------------------- ports

export type PortKind = "text" | "list" | "image" | "video" | "audio" | "any";

export interface PortSpec {
  id: string;
  label: string;
  kind: PortKind;
}

export const OUTPUT_HANDLES: Record<WorkflowNodeType, PortSpec[]> = {
  language: [
    { id: "text", label: "Text", kind: "text" },
  ],
  image: [{ id: "images", label: "Images", kind: "image" }],
  video: [{ id: "videos", label: "Videos", kind: "video" }],
  // The audio node renders one of these at a time, depending on its workflow.
  audio: [
    { id: "audios", label: "Audio", kind: "audio" },
    { id: "text", label: "Text", kind: "text" },
  ],
};

export const BASE_INPUT_HANDLES: Record<WorkflowNodeType, PortSpec[]> = {
  language: [
    { id: "prompt", label: "Prompt", kind: "text" },
    { id: "file", label: "File / Media", kind: "any" },
  ],
  image: [
    { id: "prompt", label: "Prompt", kind: "text" },
    { id: "reference_image", label: "Reference Image", kind: "image" },
  ],
  video: [{ id: "prompt", label: "Prompt", kind: "text" }],
  audio: [
    { id: "text", label: "Text / Script", kind: "text" },
    { id: "reference_audio", label: "Reference Audio", kind: "audio" },
  ],
};

/** Extra video input ports implied by the selected model's capabilities. */
export function videoCapabilityPorts(
  capabilities: Record<string, unknown>,
  task?: "fl2va" | "ref2va",
): PortSpec[] {
  const ports: PortSpec[] = [];
  if (task !== "ref2va" && capabilities.first_frame) {
    ports.push({ id: "first_frame", label: "Start Frame", kind: "image" });
  }
  if (task !== "ref2va" && capabilities.last_frame) {
    ports.push({ id: "last_frame", label: "End Frame", kind: "image" });
  }
  if (task !== "fl2va" && capabilities.references) {
    ports.push({ id: "reference_image", label: "Reference Image", kind: "image" });
  }
  return ports;
}

export function inputPortsFor(
  nodeType: WorkflowNodeType,
  capabilities: Record<string, unknown>,
  task?: "fl2va" | "ref2va",
  workflow?: string,
): PortSpec[] {
  if (nodeType === "video") {
    return [...BASE_INPUT_HANDLES.video, ...videoCapabilityPorts(capabilities, task)];
  }
  if (nodeType === "audio") {
    return audioPortsFor(workflow ?? "speak");
  }
  return BASE_INPUT_HANDLES[nodeType];
}

/** Input ports for an audio node, per Audio page workflow. */
export function audioPortsFor(workflow: string): PortSpec[] {
  switch (workflow) {
    case "clone":
      return [
        { id: "text", label: "Text / Script", kind: "text" },
        { id: "reference", label: "Reference Audio", kind: "audio" },
      ];
    case "edit":
      return [
        { id: "text", label: "Instructions", kind: "text" },
        { id: "source", label: "Source Audio", kind: "audio" },
      ];
    case "convert":
      return [
        { id: "source", label: "Source Audio", kind: "audio" },
        { id: "target", label: "Target Audio", kind: "audio" },
      ];
    case "music":
      return [{ id: "text", label: "Prompt", kind: "text" }];
    case "separate":
    case "transcribe":
      return [{ id: "source", label: "Source Audio", kind: "audio" }];
    default: // speak
      return [{ id: "text", label: "Text / Script", kind: "text" }];
  }
}

/** The single output handle an audio node exposes for its workflow. */
export function audioOutputPort(workflow: string): PortSpec {
  return workflow === "transcribe"
    ? { id: "text", label: "Text", kind: "text" }
    : { id: "audios", label: "Audio", kind: "audio" };
}

/** Every port a node type can ever expose (video: all frame/reference variants).
 * Used for quick-add menus and drag highlights before a model is chosen. */
export function allPossiblePorts(nodeType: WorkflowNodeType): PortSpec[] {
  if (nodeType === "video") {
    return [
      ...BASE_INPUT_HANDLES.video,
      { id: "first_frame", label: "Start Frame", kind: "image" },
      { id: "last_frame", label: "End Frame", kind: "image" },
      { id: "reference_image", label: "Reference Image", kind: "image" },
    ];
  }
  if (nodeType === "audio") {
    const seen = new Set<string>();
    const ports: PortSpec[] = [];
    for (const workflow of ["speak", "clone", "edit", "convert", "music", "separate", "transcribe"]) {
      for (const port of audioPortsFor(workflow)) {
        if (!seen.has(port.id)) {
          seen.add(port.id);
          ports.push(port);
        }
      }
    }
    return ports;
  }
  return BASE_INPUT_HANDLES[nodeType];
}

/** Type-safe edge validation: text feeds prompts, media feeds media ports. */
export function canConnect(sourceHandle: string | null, targetHandle: string | null): boolean {
  const source = sourceHandle ?? "text";
  const target = targetHandle ?? "prompt";
  if (target === "file") return true;
  if (target === "prompt" || target === "text") return source === "text";
  if (target === "reference" || target === "source" || target === "target") {
    return source === "audios";
  }
  if (target === "reference_image" || target === "first_frame" || target === "last_frame") {
    return source === "images" || source === "videos";
  }
  return false;
}

/** Whether a value of `sourceKind` may flow into a port of `targetKind`. */
export function kindsCompatible(sourceKind: PortKind, targetKind: PortKind): boolean {
  if (targetKind === "any") return true;
  if (targetKind === "text") return sourceKind === "text" || sourceKind === "list";
  if (targetKind === "list") return sourceKind === "list";
  if (targetKind === "image") return sourceKind === "image" || sourceKind === "video";
  if (targetKind === "video") return sourceKind === "video";
  if (targetKind === "audio") return sourceKind === "audio";
  return false;
}

/** Kind of an output handle for a node type. */
export function outputPortKind(nodeType: WorkflowNodeType, handleId: string): PortKind | null {
  return OUTPUT_HANDLES[nodeType].find((port) => port.id === handleId)?.kind ?? null;
}

/** Whether a node (given its current model capabilities) accepts a dragged kind. */
export function nodeAcceptsKind(
  nodeType: WorkflowNodeType,
  capabilities: Record<string, unknown>,
  sourceKind: PortKind,
): boolean {
  // Unknown model (no capabilities yet): accept anything the node type can ever take.
  const ports =
    capabilities && Object.keys(capabilities).length > 0
      ? inputPortsFor(nodeType, capabilities)
      : allPossiblePorts(nodeType);
  if (nodeType === "audio") {
    // Any workflow's ports count for the highlight; the node itself gates by workflow.
    const all: PortSpec[] = [];
    for (const workflow of ["speak", "clone", "edit", "convert", "music", "separate", "transcribe"]) {
      all.push(...audioPortsFor(workflow));
    }
    return all.some((port) => kindsCompatible(sourceKind, port.kind));
  }
  return ports.some((port) =>
    kindsCompatible(sourceKind, port.kind),
  );
}

/** Node types that can receive a dragged output kind (for the quick-add menu). */
export function compatibleNodeTypes(sourceKind: PortKind): WorkflowNodeType[] {
  const types: WorkflowNodeType[] = [];
  for (const nodeType of Object.keys(BASE_INPUT_HANDLES) as WorkflowNodeType[]) {
    if (allPossiblePorts(nodeType).some((port) => kindsCompatible(sourceKind, port.kind))) {
      types.push(nodeType);
    }
  }
  return types;
}

// ---------------------------------------------------------------- status visuals

export const STATUS_META: Record<NodeRunStatus, { label: string; ring: string; chip: string }> = {
  idle: { label: "Idle", ring: "", chip: "bg-muted text-muted-foreground" },
  queued: {
    label: "Queued",
    ring: "ring-1 ring-amber-400/60",
    chip: "bg-amber-400/15 text-amber-600 dark:text-amber-300",
  },
  loading_model: {
    label: "Loading model",
    ring: "ring-1 ring-sky-400/70",
    chip: "bg-sky-400/15 text-sky-600 dark:text-sky-300",
  },
  running: {
    label: "Running",
    ring: "ring-2 ring-emerald-400 shadow-[0_0_18px_-2px_rgb(52_211_153_/_0.55)]",
    chip: "bg-emerald-400/15 text-emerald-600 dark:text-emerald-300",
  },
  completed: {
    label: "Completed",
    ring: "ring-1 ring-emerald-500/70",
    chip: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  },
  error: {
    label: "Failed",
    ring: "ring-2 ring-red-500/80",
    chip: "bg-red-500/15 text-red-600 dark:text-red-300",
  },
};

export function RunStatusBadge({
  status,
  item,
  total,
  loadingModel,
}: {
  status: NodeRunStatus;
  item: number | null;
  total: number | null;
  loadingModel: string | null;
}) {
  if (status === "idle") return null;
  const meta = STATUS_META[status];
  return (
    <span
      className={cn(
        "nodrag inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium",
        meta.chip,
      )}
    >
      {(status === "running" || status === "loading_model") && (
        <Spinner className="size-3" label="Working" />
      )}
      {status === "loading_model"
        ? `Loading ${loadingModel ?? "model"}…`
        : meta.label}
      {status === "running" && total != null && total > 1 && (
        <span className="font-semibold">
          {item ?? 0} / {total}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------- shell

export const NODE_TYPE_META: Record<
  WorkflowNodeType,
  { label: string; icon: typeof FlimSlateIcon; accent: string }
> = {
  language: { label: "Language", icon: ArrowRight02Icon, accent: "text-violet-500" },
  image: { label: "Image", icon: ArrowRight01Icon, accent: "text-pink-500" },
  video: { label: "Video", icon: FlimSlateIcon, accent: "text-sky-500" },
  audio: { label: "Audio", icon: AiSpeechIcon, accent: "text-amber-500" },
};

export function NodeShell({
  data,
  selected = false,
  highlighted = false,
  children,
}: {
  data: WorkflowNodeData;
  selected?: boolean;
  highlighted?: boolean;
  children: ReactNode;
}) {
  const run = data.run;
  const meta = STATUS_META[run.status];
  const typeMeta = NODE_TYPE_META[data.node_type];
  return (
    <div
      className={cn(
        "w-72 rounded-xl border border-border bg-card text-card-foreground shadow-sm transition-shadow",
        meta.ring,
        highlighted && "ring-2 ring-sky-400",
        selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        run.status === "running" && "animate-pulse [animation-duration:2.2s]",
      )}
    >
      <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
        <HugeiconsIcon
          icon={typeMeta.icon}
          strokeWidth={1.75}
          className={cn("size-4 shrink-0", typeMeta.accent)}
        />
        <span className="text-xs font-semibold tracking-wide">{typeMeta.label}</span>
        <span className="ml-auto">
          <RunStatusBadge
            status={run.status}
            item={run.item}
            total={run.total}
            loadingModel={run.loading_model}
          />
        </span>
      </div>
      <div className="flex flex-col gap-2 px-3 py-2">{children}</div>
      {run.status === "error" && run.error && (
        <details className="border-t border-red-500/30 bg-red-500/5 px-3 py-2" open>
          <summary className="cursor-pointer text-[11px] font-medium text-red-500">
            Error
          </summary>
          <p className="mt-1 max-h-24 overflow-auto text-[11px] break-words text-muted-foreground">
            {run.error}
          </p>
        </details>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- model select

export function ModelSelect({
  catalog,
  kind,
  value,
  onChange,
  placeholder = "Select model…",
  disabled = false,
}: {
  catalog: CatalogEntry[];
  kind: CatalogEntry["kind"];
  value: string | null;
  onChange: (modelId: string | null) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const entries = useMemo(() => catalog.filter((entry) => entry.kind === kind), [catalog, kind]);
  const models = useMemo(
    () => entries.map((entry) => ({ id: entry.id, name: entry.display_name })),
    [entries],
  );
  const supportedIds = useMemo(() => new Set(entries.map((entry) => entry.id)), [entries]);
  const [open, setOpen] = useState(false);

  return (
    <div className="nodrag nowheel w-full" inert={disabled}>
      <ModelSelector
        models={models}
        value={value ?? ""}
        loaded={false}
        loadedModelIdOverride=""
        task={kind === "image" ? "text-to-image" : kind === "video" ? VIDEO_GEN_TASKS : kind === "audio" ? "text-to-speech" : undefined}
        onValueChange={(id) => {
          if (supportedIds.has(id)) onChange(id);
        }}
        rowFilter={(row) => supportedIds.has(row.id)}
        placeholder={placeholder}
        className="h-8 w-full rounded-md text-xs"
        open={!disabled && open}
        onOpenChange={setOpen}
      />
    </div>
  );
}

// ---------------------------------------------------------------- media previews

/** Loads an authenticated backend media URL into an object URL for preview. */
export function useMediaObjectUrl(url: string | null): string | null {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!url) {
      setObjectUrl(null);
      return;
    }
    if (!url.startsWith("/")) {
      setObjectUrl(url);
      return;
    }
    let cancelled = false;
    let created: string | null = null;
    void fetchObjectUrl(url)
      .then((next) => {
        if (cancelled) {
          URL.revokeObjectURL(next);
          return;
        }
        created = next;
        setObjectUrl(next);
      })
      .catch(() => {
        if (!cancelled) setObjectUrl(null);
      });
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [url]);
  return objectUrl;
}

function MediaItem({ url, kind }: { url: string; kind: "image" | "video" | "audio" }) {
  const objectUrl = useMediaObjectUrl(url);
  if (!objectUrl) {
    return (
      <div className="flex h-24 w-full items-center justify-center rounded-md bg-muted text-[10px] text-muted-foreground">
        <Spinner className="size-3.5" label="Loading media" />
      </div>
    );
  }
  if (kind === "image") {
    return (
      <img src={objectUrl} alt="Generated" className="h-24 w-full rounded-md object-cover" />
    );
  }
  if (kind === "video") {
    return (
      <video src={objectUrl} controls className="h-24 w-full rounded-md bg-black" />
    );
  }
  return <audio src={objectUrl} controls className="nowheel w-full" />;
}

/** Compact carousel/gallery for list outputs (List<Image>, List<Video>, List<Audio>). */
export function OutputGallery({
  urls,
  kind,
}: {
  urls: string[];
  kind: "image" | "video" | "audio";
}) {
  const [index, setIndex] = useState(0);
  const count = urls.length;
  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);
  if (count === 0) return null;
  return (
    <div className="nodrag nowheel flex flex-col gap-1">
      <MediaItem url={urls[Math.min(index, count - 1)]} kind={kind} />
      {count > 1 && (
        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
          <button
            type="button"
            className="rounded px-1.5 py-0.5 hover:bg-muted disabled:opacity-40"
            disabled={index === 0}
            onClick={() => setIndex((current) => Math.max(0, current - 1))}
          >
            ‹
          </button>
          <span>
            {index + 1} / {count}
          </span>
          <button
            type="button"
            className="rounded px-1.5 py-0.5 hover:bg-muted disabled:opacity-40"
            disabled={index === count - 1}
            onClick={() => setIndex((current) => Math.min(count - 1, current + 1))}
          >
            ›
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- handles

const HANDLE_CLASS = "!h-3 !w-3 !rounded-full !border !border-border";

/**
 * A row that owns its input handle: the handle is anchored to the row's vertical
 * centre and straddles the node's left border, so it always lines up with the
 * control it belongs to regardless of how tall the node grows.
 */
export function InputPortRow({ port, children }: { port: PortSpec; children: ReactNode }) {
  return (
    <div className="relative">
      <Handle
        type="target"
        id={port.id}
        position={Position.Left}
        style={{ left: -16, top: "50%", transform: "translateY(-50%)" }}
        className={cn(HANDLE_CLASS, "!bg-muted")}
        title={port.label}
      />
      {children}
    </div>
  );
}

/** A row that owns its output handle (label shown when the row has no control). */
export function OutputPortRow({
  port,
  children,
}: {
  port: PortSpec;
  children?: ReactNode;
}) {
  return (
    <div className="relative">
      <Handle
        type="source"
        id={port.id}
        position={Position.Right}
        style={{ right: -16, top: "50%", transform: "translateY(-50%)" }}
        className={cn(HANDLE_CLASS, "!bg-emerald-400/80")}
        title={port.label}
      />
      {children ?? (
        <div className="flex justify-end">
          {fieldLabel(port.label)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- file uploads

/**
 * A file picker that uploads to the library and stores the returned
 * `upload:<id>` handle in a node param. Renders the picked file's name and a
 * clear button once a file is attached.
 */
export function UploadField({
  label,
  value,
  fileName,
  accept,
  onPick,
  onClear,
  hint,
}: {
  label: string;
  value: string | null;
  fileName: string | null;
  accept?: string;
  onPick: (handle: string, name: string) => void;
  onClear: () => void;
  hint?: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="nodrag nowheel flex flex-col gap-1">
      <span className="flex items-center gap-1">
        {fieldLabel(label)}
        {hint}
      </span>
      {value ? (
        <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1">
          <span className="min-w-0 flex-1 truncate text-[11px]">{fileName ?? value}</span>
          <button
            type="button"
            aria-label={`Clear ${label}`}
            className="shrink-0 rounded px-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={onClear}
          >
            ✕
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          className="rounded-md border border-dashed border-border px-2 py-1 text-left text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
          onClick={() => inputRef.current?.click()}
        >
          {busy ? "Uploading…" : "Choose file…"}
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setBusy(true);
          uploadFiles([file])
            .then((handles) => {
              if (handles.length > 0) onPick(handles[0], file.name);
            })
            .finally(() => setBusy(false));
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------- form fields

export function fieldLabel(text: string) {
  return (
    <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
      {text}
    </span>
  );
}

export function TextField({
  value,
  onChange,
  placeholder,
  rows = 1,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  const cls =
    "nodrag nowheel w-full rounded-md border border-input bg-background px-2 py-1 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring";
  if (rows > 1) {
    return (
      <textarea
        className={cn(cls, "resize-y")}
        rows={rows}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  return (
    <input
      className={cls}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
}: {
  value: number | null;
  onChange: (next: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <input
      type="number"
      className="nodrag nowheel w-full rounded-md border border-input bg-background px-2 py-1 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
      value={value ?? ""}
      min={min}
      max={max}
      step={step}
      onChange={(event) => {
        const raw = event.target.value;
        onChange(raw === "" ? null : Number(raw));
      }}
    />
  );
}

export { Cancel01Icon };
