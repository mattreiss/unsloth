// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** Language node: prompts an LLM; outputs Text and/or Text List. */

import type { NodeProps } from "@xyflow/react";

import {
  InputHandle,
  ModelSelect,
  NodeShell,
  NumberField,
  OutputHandle,
  OUTPUT_HANDLES,
  TextField,
  fieldLabel,
  inputPortsFor,
} from "./shared";
import { useNodeContext } from "./node-context";
import { useDynamicPorts } from "./use-dynamic-ports";
import type { WorkflowFlowNode } from "../types";

export function LanguageNode({ id, data }: NodeProps<WorkflowFlowNode>) {
  const { catalog, updateNodeData } = useNodeContext();
  const ports = inputPortsFor("language", {});
  useDynamicPorts(id, ports);
  const outputs = OUTPUT_HANDLES.language;
  const run = data.run;
  const text = typeof run.outputs?.text === "string" ? run.outputs.text : null;
  const items = Array.isArray(run.outputs?.items) ? (run.outputs.items as string[]) : null;

  return (
    <NodeShell data={data}>
      <ModelSelect
        catalog={catalog}
        kind="llm"
        value={data.model_id}
        onChange={(modelId) => updateNodeData(id, { model_id: modelId })}
      />
      <div className="flex flex-col gap-1">
        {fieldLabel("Prompt ({{input}} = file content)")}
        <TextField
          value={data.prompt}
          onChange={(prompt) => updateNodeData(id, { prompt })}
          placeholder="Describe… or use {{input}}"
          rows={3}
        />
      </div>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1 text-[11px]">
          <input
            type="checkbox"
            className="nodrag"
            checked={data.output_mode === "text_list"}
            onChange={(event) =>
              updateNodeData(id, { output_mode: event.target.checked ? "text_list" : "text" })
            }
          />
          Text List mode
        </label>
        {data.output_mode === "text_list" && (
          <div className="ml-auto flex w-20 flex-col gap-0.5">
            {fieldLabel("Variations")}
            <NumberField
              value={data.variations}
              min={1}
              max={32}
              onChange={(variations) => updateNodeData(id, { variations: variations ?? 4 })}
            />
          </div>
        )}
      </div>
      {run.status === "completed" && text && (
        <div className="nodrag nowheel max-h-28 overflow-auto rounded-md bg-muted/60 p-2 text-[11px] whitespace-pre-wrap">
          {text}
        </div>
      )}
      {run.status === "completed" && items && items.length > 0 && (
        <div className="nodrag nowheel max-h-28 overflow-auto rounded-md bg-muted/60 p-2 text-[11px]">
          <ul className="list-disc pl-4">
            {items.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      {ports.map((port, index) => (
        <InputHandle key={port.id} port={port} index={index} total={ports.length} />
      ))}
      {outputs.map((port, index) => (
        <OutputHandle key={port.id} port={port} index={index} total={outputs.length} />
      ))}
    </NodeShell>
  );
}
