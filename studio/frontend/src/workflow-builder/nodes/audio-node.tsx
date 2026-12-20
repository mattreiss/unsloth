// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** Audio node: mirrors the Audio page — Speak, Clone, Edit, Convert, Music,
 * Separate and Transcribe, with ports and fields that follow the workflow. */

import type { NodeProps } from "@xyflow/react";

import { VoicePicker } from "@/features/audio/components/voice-picker";
import { AUDIO_WORKFLOWS, type AudioWorkflowId } from "@/features/audio/workflows";
import { cn } from "@/lib/utils";

import {
  InputPortRow,
  ModelSelect,
  NodeShell,
  NumberField,
  OutputGallery,
  OutputPortRow,
  TextField,
  UploadField,
  audioOutputPort,
  audioPortsFor,
  fieldLabel,
} from "./shared";
import { useNodeContext } from "./node-context";
import { useDynamicPorts } from "./use-dynamic-ports";
import type { WorkflowFlowNode } from "../types";

export function AudioNode({ id, data, selected }: NodeProps<WorkflowFlowNode>) {
  const { catalog, updateNodeData, highlightedIds } = useNodeContext();
  const params = (data.params ?? {}) as Record<string, unknown>;
  const entry = catalog.find((item) => item.kind === "audio" && item.id === data.model_id);
  const caps = (entry?.capabilities ?? {}) as Record<string, unknown>;
  const supported = Array.isArray(caps.workflows) ? (caps.workflows as string[]) : [];
  const workflow = (typeof params.workflow === "string" ? params.workflow : "speak") as AudioWorkflowId;
  const tabs = supported.length > 0 ? AUDIO_WORKFLOWS.filter((tab) => supported.includes(tab.id)) : AUDIO_WORKFLOWS;

  const ports = audioPortsFor(workflow);
  useDynamicPorts(id, ports);
  const run = data.run;
  const audios = Array.isArray(run.outputs?.audios) ? (run.outputs.audios as string[]) : [];
  const textOutput = typeof run.outputs?.text === "string" ? run.outputs.text : null;

  const setParams = (patch: Record<string, unknown>) =>
    updateNodeData(id, { params: { ...params, ...patch } });

  const port = (handleId: string) => ports.find((item) => item.id === handleId)!;
  const audioUpload = (handleId: string, label: string) => {
    const fieldPort = port(handleId);
    return (
      <InputPortRow port={fieldPort}>
        <UploadField
          label={label}
          value={typeof params[handleId] === "string" ? (params[handleId] as string) : null}
          fileName={
            typeof params[`${handleId}_name`] === "string"
              ? (params[`${handleId}_name`] as string)
              : null
          }
          accept="audio/*"
          onPick={(handle, name) => setParams({ [handleId]: handle, [`${handleId}_name`]: name })}
          onClear={() => setParams({ [handleId]: null, [`${handleId}_name`]: null })}
        />
      </InputPortRow>
    );
  };

  return (
    <NodeShell data={data} selected={selected} highlighted={highlightedIds.has(id)}>
      <ModelSelect
        catalog={catalog}
        kind="audio"
        value={data.model_id}
        onChange={(modelId) => updateNodeData(id, { model_id: modelId })}
      />
      <div className="flex flex-wrap gap-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setParams({ workflow: tab.id })}
            className={cn(
              "rounded-md border px-1.5 py-0.5 text-[10px] font-medium",
              workflow === tab.id
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:bg-accent",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {(workflow === "speak" || workflow === "clone" || workflow === "edit" || workflow === "music") && (
        <InputPortRow port={port("text")}>
          <div className="flex flex-col gap-1">
            {fieldLabel(workflow === "edit" ? "Instructions" : workflow === "music" ? "Prompt" : "Text / Script")}
            <TextField
              value={data.prompt}
              onChange={(prompt) => updateNodeData(id, { prompt })}
              placeholder={
                workflow === "music"
                  ? "Describe the song or sound…"
                  : workflow === "edit"
                    ? "What should change in the recording?"
                    : "Speech to synthesize…"
              }
              rows={3}
            />
          </div>
        </InputPortRow>
      )}
      {(workflow === "speak" || workflow === "clone") && (
        <div className="flex flex-col gap-1">
          {fieldLabel("Voice")}
          <VoicePicker
            selectedId={typeof params.voice_id === "string" ? params.voice_id : null}
            onSelect={(voice) => setParams({ voice_id: voice.id, voice_name: voice.name })}
            onDeselect={() => setParams({ voice_id: null, voice_name: null })}
            className="nodrag nowheel"
          />
        </div>
      )}
      {workflow === "clone" && audioUpload("reference", "Reference Audio")}
      {workflow === "edit" && audioUpload("source", "Source Audio")}
      {workflow === "music" && (
        <div className="flex flex-col gap-1">
          {fieldLabel("Lyrics")}
          <TextField
            value={typeof params.lyrics === "string" ? params.lyrics : ""}
            onChange={(lyrics) => setParams({ lyrics })}
            placeholder="Song lyrics (optional)…"
            rows={2}
          />
        </div>
      )}
      {workflow === "convert" && (
        <>
          {audioUpload("source", "Source Audio")}
          {audioUpload("target", "Target Audio")}
          <div className="flex items-center gap-2">
            <div className="w-24">{fieldLabel("Pitch")}</div>
            <div className="flex-1">
              <NumberField
                value={typeof params.pitch === "number" ? params.pitch : null}
                onChange={(pitch) => setParams({ pitch })}
                min={-24}
                max={24}
              />
            </div>
          </div>
        </>
      )}
      {(workflow === "separate" || workflow === "transcribe") && audioUpload("source", "Source Audio")}
      {audios.length > 0 && <OutputGallery urls={audios} kind="audio" />}
      {textOutput && (
        <div className="nodrag nowheel max-h-28 overflow-auto rounded-md bg-muted/60 p-2 text-[11px] whitespace-pre-wrap">
          {textOutput}
        </div>
      )}
      <OutputPortRow port={audioOutputPort(workflow)} />
    </NodeShell>
  );
}
