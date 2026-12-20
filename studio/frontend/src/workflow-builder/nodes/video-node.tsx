// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/**
 * Video node: reuses the Video page's own controls (aspect ratio + paired
 * dimension selects, frame-rate dropdown, ParamSliders) and adds the
 * model-dependent image ports (start/end frame or reference images).
 */

import type { NodeProps } from "@xyflow/react";
import { ArrowLeftRightIcon, ArrowUpDownIcon } from "@hugeicons/core-free-icons";
import { useMemo, useState } from "react";

import {
  AspectRatioSelect,
  ASPECT_RATIOS,
  DimensionSelect,
} from "@/components/media-size-controls";
import { NegativePromptField, PROMPT_BOX_CLASS } from "@/components/negative-prompt-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ParamSlider } from "@/features/chat";
import type { VideoGenerationDefaults } from "@/features/video/api";
import { videoFpsOptions } from "@/features/video/video-fps";
import {
  lockedVideoSize,
  snapVideoDim,
  videoDimOptions,
  videoSizeAspect,
  videoSizeLimits,
} from "@/features/video/video-size";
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

const FALLBACK_PRESETS: Array<[number, number]> = [
  [832, 480],
  [480, 832],
  [1280, 720],
  [720, 1280],
];

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function VideoNode({ id, data, selected }: NodeProps<WorkflowFlowNode>) {
  const { catalog, updateNodeData, highlightedIds } = useNodeContext();
  const params = (data.params ?? {}) as Record<string, unknown>;
  const entry = catalog.find((item) => item.kind === "video" && item.id === data.model_id);
  const caps = (entry?.capabilities ?? {}) as Record<string, unknown>;

  // Rebuild the VideoGenerationDefaults the size/fps helpers expect from the
  // catalog capabilities, so the node offers exactly the rates/sizes the
  // model supports (same rules as the Video page).
  const defaults = useMemo<VideoGenerationDefaults>(
    () => ({
      steps: num(caps.default_steps, 30),
      guidance: num(caps.default_guidance, 1),
      num_frames: num(caps.default_num_frames, 81),
      fps: num(caps.default_fps, 24),
      frame_step: num(caps.frame_step, 1),
      frame_offset: num(caps.frame_offset, 0),
      duration_presets: [],
      resolution_multiple: num(caps.resolution_multiple, 32),
      resolution_presets: [],
      fps_choices: (caps.fps_choices as number[] | null | undefined) ?? undefined,
      min_num_frames: (caps.min_num_frames as number | null | undefined) ?? null,
      max_num_frames: (caps.max_num_frames as number | null | undefined) ?? null,
    }),
    [caps],
  );
  const presets = useMemo(() => {
    const fromCaps = caps.resolution_presets;
    return Array.isArray(fromCaps) && fromCaps.length > 0
      ? (fromCaps as Array<[number, number]>)
      : FALLBACK_PRESETS;
  }, [caps]);

  const sizeLimits = useMemo(() => videoSizeLimits(defaults, presets), [defaults, presets]);
  const fpsOptions = useMemo(() => videoFpsOptions(defaults), [defaults]);

  const width = typeof params.width === "number" ? params.width : presets[0][0];
  const height = typeof params.height === "number" ? params.height : presets[0][1];
  const matched = videoSizeAspect(width, height, sizeLimits, ASPECT_RATIOS);
  const aspect = typeof params.aspect === "string" ? params.aspect : matched.key;
  const portrait = typeof params.portrait === "boolean" ? params.portrait : matched.portrait;
  const [negativeOpen, setNegativeOpen] = useState(false);

  // Models that accept both frames and references (MiniMax-H3) run one or the
  // other per task, so the node picks a mode and exposes only that mode's ports.
  const taskModes = Boolean(caps.first_frame && caps.references);
  const videoTask = taskModes
    ? params.video_task === "ref2va"
      ? "ref2va"
      : "fl2va"
    : undefined;
  const ports = inputPortsFor("video", caps, videoTask);
  useDynamicPorts(id, ports);
  const outputs = OUTPUT_HANDLES.video;
  const run = data.run;
  const videos = Array.isArray(run.outputs?.videos) ? (run.outputs.videos as string[]) : [];
  const promptPort = ports.find((port) => port.id === "prompt")!;

  const setParams = (patch: Record<string, unknown>) =>
    updateNodeData(id, { params: { ...params, ...patch } });

  const dimOptions = videoDimOptions(sizeLimits);
  const lockedRatio = aspect !== "custom" ? ASPECT_RATIOS[aspect] : undefined;

  // Same ratio-lock rules as the Video page: a named ratio keeps the paired
  // dimension in step (a trained size of that ratio wins), "custom" frees
  // both, Flip swaps W/H.
  const changeAspect = (key: string) => {
    if (key === "custom") {
      setParams({ aspect: "custom" });
      return;
    }
    const [a, b] = ASPECT_RATIOS[key];
    const ratioHW = portrait ? a / b : b / a;
    setParams({ aspect: key, height: snapVideoDim(width * ratioHW, sizeLimits) });
  };
  const changeWidth = (v: number) => {
    if (!lockedRatio) {
      setParams({ width: v });
      return;
    }
    const [w, h] = lockedVideoSize("width", v, lockedRatio, portrait, sizeLimits);
    setParams({ width: w, height: h });
  };
  const changeHeight = (v: number) => {
    if (!lockedRatio) {
      setParams({ height: v });
      return;
    }
    const [w, h] = lockedVideoSize("height", v, lockedRatio, portrait, sizeLimits);
    setParams({ width: w, height: h });
  };
  const flipDimensions = () => {
    setParams({ width: height, height: width, portrait: !portrait });
  };

  const framePorts = ports.filter((port) => port.id !== "prompt");

  return (
    <NodeShell data={data} selected={selected} highlighted={highlightedIds.has(id)}>
      <ModelSelect
        catalog={catalog}
        kind="video"
        value={data.model_id}
        onChange={(modelId) => updateNodeData(id, { model_id: modelId })}
      />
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
            placeholder="Describe the clip…"
            rows={3}
          />
          <NegativePromptField
            value={typeof params.negative_prompt === "string" ? params.negative_prompt : ""}
            onChange={(negative_prompt) => setParams({ negative_prompt })}
            open={negativeOpen}
            onOpenChange={setNegativeOpen}
            hint="Things to keep out of the clip."
          />
        </div>
      </InputPortRow>
      {taskModes && (
        <div className="flex flex-col gap-1">
          {fieldLabel("Mode")}
          <div className="nodrag nowheel flex-1">
            <Select
              value={videoTask ?? "fl2va"}
              onValueChange={(v) => setParams({ video_task: v })}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fl2va">Start / End frames</SelectItem>
                <SelectItem value="ref2va">Reference images</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      {framePorts.map((port) => (
        <InputPortRow key={port.id} port={port}>
          <UploadField
            label={port.label}
            value={typeof params[port.id] === "string" ? (params[port.id] as string) : null}
            fileName={
              typeof params[`${port.id}_name`] === "string"
                ? (params[`${port.id}_name`] as string)
                : null
            }
            accept="image/*"
            onPick={(handle, name) => setParams({ [port.id]: handle, [`${port.id}_name`]: name })}
            onClear={() => setParams({ [port.id]: null, [`${port.id}_name`]: null })}
          />
        </InputPortRow>
      ))}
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
            snap={(n) => snapVideoDim(n, sizeLimits)}
          />
          <DimensionSelect
            icon={ArrowUpDownIcon}
            label="Height"
            value={height}
            onChange={changeHeight}
            options={dimOptions}
            snap={(n) => snapVideoDim(n, sizeLimits)}
          />
        </div>
      </div>
      {fpsOptions == null ? (
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-muted-foreground">Frame rate</span>
          <span className="font-mono font-medium text-foreground">
            Fixed {num(caps.default_fps, defaults.fps)} fps
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <div className="w-24">{fieldLabel("Frame rate")}</div>
          <div className="nodrag nowheel flex-1">
            <Select
              value={String(num(params.fps, defaults.fps))}
              onValueChange={(v) => setParams({ fps: Number(v) })}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {fpsOptions.map((f) => (
                  <SelectItem key={f} value={String(f)}>
                    {f} fps
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      <ParamSlider
        inline={true}
        label="Frames"
        value={num(params.num_frames, defaults.num_frames)}
        min={num(caps.min_num_frames, defaults.frame_step)}
        max={num(caps.max_num_frames, 121)}
        step={defaults.frame_step}
        onChange={(num_frames) => setParams({ num_frames })}
        commitWhileDragging={true}
      />
      <ParamSlider
        inline={true}
        label="Steps"
        value={num(params.steps, defaults.steps)}
        min={1}
        max={100}
        step={1}
        onChange={(steps) => setParams({ steps })}
        commitWhileDragging={true}
      />
      <ParamSlider
        inline={true}
        label="Guidance"
        value={num(params.guidance, defaults.guidance)}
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
      {videos.length > 0 && <OutputGallery urls={videos} kind="video" />}
      <div className="flex flex-col gap-1.5">
        {outputs.map((port) => (
          <OutputPortRow key={port.id} port={port} />
        ))}
      </div>
    </NodeShell>
  );
}
