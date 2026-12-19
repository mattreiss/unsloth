// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as ReactFlow from "@xyflow/react";

import type * as EditorModule from "../src/workflow-builder/workflow-editor-page.tsx";
import { loadWithStubs } from "./helpers/module-stubs.ts";

const { WorkflowEditorPage } = loadWithStubs<typeof EditorModule>(
  new URL("../src/workflow-builder/workflow-editor-page.tsx", import.meta.url),
  {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "@xyflow/react": ReactFlow,
    "@xyflow/react/dist/style.css": {},
    "@hugeicons/core-free-icons": {},
    "@hugeicons/react": {},
    "@tanstack/react-router": { useNavigate: () => () => {} },
    "@/components/ui/button": {},
    "@/components/ui/spinner": { Spinner: () => null },
    "@/lib/utils": {},
    "./agent-drawer": {},
    "./api": {},
    "./nodes/shared": {},
    "./nodes/node-context": { NodeContext: React.createContext(null) },
    "./nodes/language-node": {},
    "./nodes/image-node": {},
    "./nodes/video-node": {},
    "./nodes/audio-node": {},
    "./use-workflow-run": { useWorkflowRun: () => ({}) },
    "./types": {},
  },
);

test("the workflow editor can access React Flow while loading", () => {
  const html = renderToStaticMarkup(
    React.createElement(WorkflowEditorPage, { workflowId: "new-workflow" }),
  );
  assert.match(html, /Loading workflow/);
});
