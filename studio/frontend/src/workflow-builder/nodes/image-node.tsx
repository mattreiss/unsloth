// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** Image node: generates images from a prompt + optional reference image. */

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
import type { WorkflowFlowNode } from "../types";

export function ImageNode({ id, data }: NodeProps<WorkflowFlowNode>) {
  const { catalog, updateNodeData } = useNodeContext();
  const ports = inputPortsFor("image", {});
  useDynamicPorts(id, ports);
  const outputs = OUTPUT_HANDLES.image;
  const run = data.run;
  const images = Array.isArray(run.outputs?.images) ? (run.outputs.images as string[]) : [];
  const setParam = (key: string, value: unknown) =>
    updateNodeData(id, { params: { ...(data.params ?? {}), [key]: value } });

  return (
    <NodeShell data={data}>
      <ModelSelect
        catalog={catalog}
        kind="image"
        value={data.model_id}
        onChange={(modelId) => updateNodeData(id, { model_id: modelId })}
      />
      <div className="flex flex-col gap-1">
        {fieldLabel("Prompt")}
        <TextField
          value={data.prompt}
          onChange={(prompt) => updateNodeData(id, { prompt })}
          placeholder="Describe the image…"
          rows={2}
        />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="flex flex-col gap-0.5">
          {fieldLabel("W")}
          <NumberField value={(data.params?.width as number) ?? 1024} onChange={(v) => setParam("width", v)} />
        </div>
        <div className="flex flex-col gap-0.5">
          {fieldLabel("H")}
          <NumberField value={(data.params?.height as number) ?? 1024} onChange={(v) => setParam("height", v)} />
        </div>
        <div className="flex flex-col gap-0.5">
          {fieldLabel("Steps")}
          <NumberField value={(data.params?.steps as number) ?? 9} onChange={(v) => setParam("steps", v)} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-0.5">
          {fieldLabel("Guidance")}
          <NumberField
            value={(data.params?.guidance as number) ?? 0}
            step={0.5}
            onChange={(v) => setParam("guidance", v)}
          />
        </div>
        <div className="flex flex-col gap-0.5">
          {fieldLabel("Seed")}
          <NumberField value={(data.params?.seed as number) ?? null} onChange={(v) => setParam("seed", v)} />
        </div>
      </div>
      {images.length > 0 && <OutputGallery urls={images} kind="image" />}
      {ports.map((port, index) => (
        <InputHandle key={port.id} port={port} index={index} total={ports.length} />
      ))}
      {outputs.map((port, index) => (
        <OutputHandle key={port.id} port={port} index={index} total={outputs.length} />
      ))}
    </NodeShell>
  );
}
