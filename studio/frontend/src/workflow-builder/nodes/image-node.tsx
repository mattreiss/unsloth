// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/**
 * Image node: reuses the Images page's own controls (workflow tabs, aspect
 * ratio + paired dimension selects, negative prompt, ParamSliders) so the
 * node matches the main generation UI.
 */

import type { NodeProps } from "@xyflow/react";
import { ArrowLeftRightIcon, ArrowUpDownIcon } from "@hugeicons/core-free-icons";
import { useState } from "react";

import {
  AspectRatioSelect,
  ASPECT_RATIOS,
  DimensionSelect,
  matchAspect,
} from "@/components/media-size-controls";
import { NegativePromptField, PROMPT_BOX_CLASS } from "@/components/negative-prompt-field";
import { ParamSlider } from "@/features/chat";
import type { DiffusionConditioning } from "@/features/images/api";
import { sizeLimitsFrom, snapDim } from "@/features/images/image-size";
import { WORKFLOW_TABS } from "@/features/images/workflows";
import { cn } from "@/lib/utils";

import {
  InputPortRow,
  ModelSelect,
  NodeShell,
  NumberField,
  OutputGallery,
  OutputPortRow,
  OUTPUT_HANDLES,
  UploadField,
  fieldLabel,
  inputPortsFor,
} from "./shared";
import { useNodeContext } from "./node-context";
import { useDynamicPorts } from "./use-dynamic-ports";
import type { WorkflowFlowNode } from "../types";

// Copied from the Images page so the node offers the same resolution menu.
const DIM_OPTIONS = [
  256, 320, 384, 448, 512, 576, 640, 704, 768, 832, 896, 960, 1024, 1152, 1280,
  1408, 1536, 1664, 1792, 1920, 2048, 2304, 2560, 2752,
];

/** Workflows whose engine call takes a source image via `init_image`. */
const SOURCE_IMAGE_WORKFLOWS = new Set(["edit", "img2img", "inpaint", "outpaint", "upscale"]);

export function ImageNode({ id, data, selected }: NodeProps<WorkflowFlowNode>) {
  const { catalog, updateNodeData, highlightedIds } = useNodeContext();
  const params = (data.params ?? {}) as Record<string, unknown>;
  const entry = catalog.find((item) => item.kind === "image" && item.id === data.model_id);
  const caps = (entry?.capabilities ?? {}) as Record<string, unknown>;
  const sizeLimits = sizeLimitsFrom((caps.conditioning ?? null) as DiffusionConditioning | null);

  const width = typeof params.width === "number" ? params.width : 1024;
  const height = typeof params.height === "number" ? params.height : 1024;
  const matched = matchAspect(width, height);
  const aspect = typeof params.aspect === "string" ? params.aspect : matched.key;
  const portrait = typeof params.portrait === "boolean" ? params.portrait : matched.portrait;
  const workflow = typeof params.workflow === "string" ? params.workflow : null;
  const [negativeOpen, setNegativeOpen] = useState(false);

  const ports = inputPortsFor("image", {});
  useDynamicPorts(id, ports);
  const outputs = OUTPUT_HANDLES.image;
  const run = data.run;
  const images = Array.isArray(run.outputs?.images) ? (run.outputs.images as string[]) : [];
  const promptPort = ports.find((port) => port.id === "prompt")!;
  const referencePort = ports.find((port) => port.id === "reference_image")!;

  const setParams = (patch: Record<string, unknown>) =>
    updateNodeData(id, { params: { ...params, ...patch } });

  const supportedWorkflows = Array.isArray(caps.workflows)
    ? (caps.workflows as string[])
    : null;
  const tabs = supportedWorkflows
    ? WORKFLOW_TABS.filter((tab) =>
        supportedWorkflows.includes(tab.requires === null ? "txt2img" : tab.requires),
      )
    : WORKFLOW_TABS;

  const onModelChange = (modelId: string | null) => {
    const nextEntry = catalog.find((item) => item.kind === "image" && item.id === modelId);
    const nextCaps = ((nextEntry?.capabilities ?? {}) as Record<string, unknown>);
    const nextWorkflows = Array.isArray(nextCaps.workflows)
      ? (nextCaps.workflows as string[])
      : null;
    const nextParams: Record<string, unknown> = { ...params };
    // Drop a workflow the new model cannot run, falling back to plain creation.
    if (workflow !== null && nextWorkflows && !nextWorkflows.includes(workflow)) {
      nextParams.workflow = null;
    }
    updateNodeData(id, { model_id: modelId, params: nextParams });
  };

  // Same ratio-lock rules as the Images page: a named ratio keeps the paired
  // dimension in step, "custom" frees both, Flip swaps W/H. ratioHW is h/w.
  const ratioHW = (a: number, b: number) => (portrait ? a / b : b / a);
  const changeAspect = (key: string) => {
    if (key === "custom") {
      setParams({ aspect: "custom" });
      return;
    }
    const [a, b] = ASPECT_RATIOS[key];
    setParams({ aspect: key, height: snapDim(width * ratioHW(a, b), sizeLimits) });
  };
  const changeWidth = (v: number) => {
    if (aspect === "custom") {
      setParams({ width: v });
      return;
    }
    const [a, b] = ASPECT_RATIOS[aspect];
    setParams({ width: v, height: snapDim(v * ratioHW(a, b), sizeLimits) });
  };
  const changeHeight = (v: number) => {
    if (aspect === "custom") {
      setParams({ height: v });
      return;
    }
    const [a, b] = ASPECT_RATIOS[aspect];
    setParams({ height: v, width: snapDim(v / ratioHW(a, b), sizeLimits) });
  };
  const flipDimensions = () => {
    setParams({ width: height, height: width, portrait: !portrait });
  };

  const dimOptions = DIM_OPTIONS.filter(
    (n) => n <= sizeLimits.maxSide && n % sizeLimits.multiple === 0,
  );

  return (
    <NodeShell data={data} selected={selected} highlighted={highlightedIds.has(id)}>
      <ModelSelect
        catalog={catalog}
        kind="image"
        value={data.model_id}
        onChange={onModelChange}
      />
      {tabs.length > 1 && (
        <div className="nodrag nowheel flex flex-wrap gap-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              title={tab.hint}
              onClick={() => setParams({ workflow: tab.requires })}
              className={cn(
                "rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors",
                workflow === tab.requires
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      <InputPortRow port={promptPort}>
        <div className="flex flex-col gap-1.5">
          {fieldLabel("Prompt")}
          <textarea
            className={cn(
              PROMPT_BOX_CLASS,
              "nodrag nowheel w-full resize-none px-2.5 py-1.5 text-[11px] leading-snug outline-none",
            )}
            value={data.prompt}
            onChange={(event) => updateNodeData(id, { prompt: event.target.value })}
            placeholder="Describe the image…"
            rows={3}
          />
          <NegativePromptField
            value={typeof params.negative_prompt === "string" ? params.negative_prompt : ""}
            onChange={(negative_prompt) => setParams({ negative_prompt })}
            open={negativeOpen}
            onOpenChange={setNegativeOpen}
            hint="Things to keep out of the image."
          />
        </div>
      </InputPortRow>
      {workflow !== null && SOURCE_IMAGE_WORKFLOWS.has(workflow) && (
        <UploadField
          label="Source image"
          value={typeof params.init_image === "string" ? params.init_image : null}
          fileName={typeof params.init_image_name === "string" ? params.init_image_name : null}
          accept="image/*"
          onPick={(handle, name) => setParams({ init_image: handle, init_image_name: name })}
          onClear={() => setParams({ init_image: null, init_image_name: null })}
        />
      )}
      {workflow === "inpaint" && (
        <UploadField
          label="Mask"
          value={typeof params.mask_image === "string" ? params.mask_image : null}
          fileName={typeof params.mask_image_name === "string" ? params.mask_image_name : null}
          accept="image/*"
          onPick={(handle, name) => setParams({ mask_image: handle, mask_image_name: name })}
          onClear={() => setParams({ mask_image: null, mask_image_name: null })}
        />
      )}
      {(workflow === "img2img" || workflow === "edit") && (
        <ParamSlider
          inline={true}
          label="Strength"
          value={typeof params.strength === "number" ? params.strength : 0.75}
          min={0}
          max={1}
          step={0.05}
          onChange={(strength) => setParams({ strength })}
          commitWhileDragging={true}
        />
      )}
      {workflow === "upscale" && (
        <ParamSlider
          inline={true}
          label="Upscale"
          value={typeof params.upscale === "number" ? params.upscale : 2}
          min={1}
          max={4}
          step={0.25}
          onChange={(upscale) => setParams({ upscale })}
          commitWhileDragging={true}
        />
      )}
      <InputPortRow port={referencePort}>
        <UploadField
          label="Reference image"
          value={typeof params.reference_image === "string" ? params.reference_image : null}
          fileName={
            typeof params.reference_image_name === "string" ? params.reference_image_name : null
          }
          accept="image/*"
          onPick={(handle, name) =>
            setParams({ reference_image: handle, reference_image_name: name })
          }
          onClear={() => setParams({ reference_image: null, reference_image_name: null })}
        />
      </InputPortRow>
      <div className="flex flex-col gap-1">
        {fieldLabel("Aspect ratio")}
        <AspectRatioSelect
          value={aspect}
          onValueChange={changeAspect}
          portrait={portrait}
          onFlip={flipDimensions}
        />
      </div>
      <div className="flex flex-col gap-1">
        {fieldLabel("Resolution")}
        <div className="nodrag nowheel flex items-center gap-2">
          <DimensionSelect
            icon={ArrowLeftRightIcon}
            label="Width"
            value={width}
            onChange={changeWidth}
            options={dimOptions}
            snap={(n) => snapDim(n, sizeLimits)}
          />
          <DimensionSelect
            icon={ArrowUpDownIcon}
            label="Height"
            value={height}
            onChange={changeHeight}
            options={dimOptions}
            snap={(n) => snapDim(n, sizeLimits)}
          />
        </div>
      </div>
      <ParamSlider
        inline={true}
        label="Steps"
        value={typeof params.steps === "number" ? params.steps : 9}
        min={1}
        max={100}
        step={1}
        onChange={(steps) => setParams({ steps })}
        commitWhileDragging={true}
      />
      <ParamSlider
        inline={true}
        label="Guidance"
        value={typeof params.guidance === "number" ? params.guidance : 0}
        min={0}
        max={20}
        step={0.5}
        onChange={(guidance) => setParams({ guidance })}
        commitWhileDragging={true}
      />
      <div className="flex items-center gap-2">
        <div className="w-24">
          {fieldLabel("Seed")}
        </div>
        <div className="flex-1">
          <NumberField
            value={typeof params.seed === "number" ? params.seed : null}
            onChange={(seed) => setParams({ seed })}
          />
        </div>
      </div>
      {images.length > 0 && <OutputGallery urls={images} kind="image" />}
      <div className="flex flex-col gap-1.5">
        {outputs.map((port) => (
          <OutputPortRow key={port.id} port={port} />
        ))}
      </div>
    </NodeShell>
  );
}
