// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/**
 * Video node: prompt + model-dependent image ports (start/end frame or
 * reference images), matching the capabilities exposed by the Video UI.
 */

import type { NodeProps } from "@xyflow/react";

import {
  InputHandle,
  ModelSelect,
  NodeShell,
  NumberField,
  OutputGallery,
  OutputHandle,
  OUTPUT_HANDLES,
  TextField,
  fieldLabel,
  inputPortsFor,
} from "./shared";
import { useNodeContext } from "./node-context";
import { useDynamicPorts } from "./use-dynamic-ports";
import type { CatalogEntry, WorkflowFlowNode } from "../types";

function capabilitiesFor(catalog: CatalogEntry[], modelId: string | null): Record<string, unknown> {
  if (!modelId) return {};
  const entry = catalog.find((item) => item.kind === "video" && item.id === modelId);
  const caps = (entry?.capabilities ?? {}) as Record<string, unknown>;
  return {
    first_frame: Boolean(caps.accepts_first_frame),
    last_frame: Boolean(caps.accepts_last_frame),
    references: Boolean(caps.supports_references),
  };
}

export function VideoNode({ id, data }: NodeProps<WorkflowFlowNode>) {
  const { catalog, updateNodeData } = useNodeContext();
  const capabilities = capabilitiesFor(catalog, data.model_id);
  const ports = inputPortsFor("video", capabilities);
  useDynamicPorts(id, ports);
  const outputs = OUTPUT_HANDLES.video;
  const run = data.run;
  const videos = Array.isArray(run.outputs?.videos) ? (run.outputs.videos as string[]) : [];
  const setParam = (key: string, value: unknown) =>
    updateNodeData(id, { params: { ...(data.params ?? {}), [key]: value } });

  return (
    <NodeShell data={data}>
      <ModelSelect
        catalog={catalog}
        kind="video"
        value={data.model_id}
        onChange={(modelId) => updateNodeData(id, { model_id: modelId })}
      />
      <div className="flex flex-col gap-1">
        {fieldLabel("Prompt")}
        <TextField
          value={data.prompt}
          onChange={(prompt) => updateNodeData(id, { prompt })}
          placeholder="Describe the clip…"
          rows={2}
        />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="flex flex-col gap-0.5">
          {fieldLabel("Frames")}
          <NumberField value={(data.params?.num_frames as number) ?? null} step={8} onChange={(v) => setParam("num_frames", v)} />
        </div>
        <div className="flex flex-col gap-0.5">
          {fieldLabel("FPS")}
          <NumberField value={(data.params?.fps as number) ?? null} onChange={(v) => setParam("fps", v)} />
        </div>
        <div className="flex flex-col gap-0.5">
          {fieldLabel("Steps")}
          <NumberField value={(data.params?.steps as number) ?? null} onChange={(v) => setParam("steps", v)} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-0.5">
          {fieldLabel("Guidance")}
          <NumberField
            value={(data.params?.guidance as number) ?? null}
            step={0.5}
            onChange={(v) => setParam("guidance", v)}
          />
        </div>
        <div className="flex flex-col gap-0.5">
          {fieldLabel("Seed")}
          <NumberField value={(data.params?.seed as number) ?? null} onChange={(v) => setParam("seed", v)} />
        </div>
      </div>
      {videos.length > 0 && <OutputGallery urls={videos} kind="video" />}
      {ports.map((port, index) => (
        <InputHandle key={port.id} port={port} index={index} total={ports.length} />
      ))}
      {outputs.map((port, index) => (
        <OutputHandle key={port.id} port={port} index={index} total={outputs.length} />
      ))}
    </NodeShell>
  );
}
