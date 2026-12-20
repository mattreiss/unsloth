// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** Language node: prompts an LLM. One Text output — a string, or a list of
 * variations when Text List mode is on (downstream nodes iterate per item). */

import type { NodeProps } from "@xyflow/react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import {
  InputPortRow,
  ModelSelect,
  NodeShell,
  NumberField,
  OutputPortRow,
  OUTPUT_HANDLES,
  TextField,
  UploadField,
  fieldLabel,
  inputPortsFor,
} from "./shared";
import { useNodeContext } from "./node-context";
import { useDynamicPorts } from "./use-dynamic-ports";
import type { WorkflowFlowNode } from "../types";

/** Info icon whose hover tooltip carries the explanation. */
function Hint({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="nodrag inline-flex text-muted-foreground/70 hover:text-muted-foreground">
          <HugeiconsIcon icon={InformationCircleIcon} className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-56 text-[11px] leading-snug">{text}</TooltipContent>
    </Tooltip>
  );
}

export function LanguageNode({ id, data, selected }: NodeProps<WorkflowFlowNode>) {
  const { catalog, updateNodeData, highlightedIds } = useNodeContext();
  const ports = inputPortsFor("language", {});
  useDynamicPorts(id, ports);
  const run = data.run;
  const output = run.outputs?.text;
  const text = typeof output === "string" ? output : null;
  const items = Array.isArray(output) ? (output as string[]) : null;
  const promptPort = ports.find((port) => port.id === "prompt")!;
  const filePort = ports.find((port) => port.id === "file")!;
  const outputPort = OUTPUT_HANDLES.language[0];

  return (
    <NodeShell data={data} selected={selected} highlighted={highlightedIds.has(id)}>
      <ModelSelect
        catalog={catalog}
        kind="llm"
        value={data.model_id}
        onChange={(modelId) => updateNodeData(id, { model_id: modelId })}
      />
      <InputPortRow port={promptPort}>
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-1">
            {fieldLabel("Prompt")}
            <Hint text="What to ask the model. Type {{input}} to insert the content from the File / Media port (text from a connected node, or an attached file). An empty prompt sends just the file content." />
          </span>
          <TextField
            value={data.prompt}
            onChange={(prompt) => updateNodeData(id, { prompt })}
            placeholder="Describe what to generate…"
            rows={3}
          />
        </div>
      </InputPortRow>
      <InputPortRow port={filePort}>
        <UploadField
          label="File / Media"
          value={(data.params?.file_path as string) ?? null}
          fileName={(data.params?.file_name as string) ?? null}
          onPick={(handle, name) =>
            updateNodeData(id, {
              params: { ...(data.params ?? {}), file_path: handle, file_name: name },
            })
          }
          onClear={() =>
            updateNodeData(id, {
              params: { ...data.params, file_path: null, file_name: null },
            })
          }
          hint={<Hint text="Attach a file, or connect a Text output here. Text replaces {{input}} in the prompt; images are sent to the model as pictures." />}
        />
      </InputPortRow>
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
          Text List
          <Hint text="Generate N variations instead of one reply. The Text output becomes a list, and downstream nodes run once per variation." />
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
      <OutputPortRow port={outputPort} />
    </NodeShell>
  );
}
