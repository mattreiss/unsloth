// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** Audio node: TTS from a script, optional voice id for cloning models. */

import type { NodeProps } from "@xyflow/react";

import {
  InputHandle,
  ModelSelect,
  NodeShell,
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

export function AudioNode({ id, data }: NodeProps<WorkflowFlowNode>) {
  const { catalog, updateNodeData } = useNodeContext();
  const ports = inputPortsFor("audio", {});
  useDynamicPorts(id, ports);
  const outputs = OUTPUT_HANDLES.audio;
  const run = data.run;
  const audios = Array.isArray(run.outputs?.audios) ? (run.outputs.audios as string[]) : [];
  const entry = catalog.find((item) => item.kind === "audio" && item.id === data.model_id);
  const canClone = Boolean((entry?.capabilities as Record<string, unknown> | undefined)?.clone);

  return (
    <NodeShell data={data}>
      <ModelSelect
        catalog={catalog}
        kind="audio"
        value={data.model_id}
        onChange={(modelId) => updateNodeData(id, { model_id: modelId })}
      />
      <div className="flex flex-col gap-1">
        {fieldLabel("Text / Script")}
        <TextField
          value={data.prompt}
          onChange={(prompt) => updateNodeData(id, { prompt })}
          placeholder="Speech to synthesize…"
          rows={3}
        />
      </div>
      {canClone && (
        <div className="flex flex-col gap-1">
          {fieldLabel("Voice ID (clone)")}
          <TextField
            value={(data.params?.voice_id as string) ?? ""}
            onChange={(voiceId) =>
              updateNodeData(id, { params: { ...(data.params ?? {}), voice_id: voiceId } })
            }
            placeholder="voice id"
          />
        </div>
      )}
      {audios.length > 0 && <OutputGallery urls={audios} kind="audio" />}
      {ports.map((port, index) => (
        <InputHandle key={port.id} port={port} index={index} total={ports.length} />
      ))}
      {outputs.map((port, index) => (
        <OutputHandle key={port.id} port={port} index={index} total={outputs.length} />
      ))}
    </NodeShell>
  );
}
