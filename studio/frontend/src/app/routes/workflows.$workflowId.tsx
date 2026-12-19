// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { createRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { lazy } from "react";
import { requireAuth } from "../auth-guards";
import { Route as rootRoute } from "./__root";

const WorkflowEditorPage = lazy(() =>
  import("@/workflow-builder/workflow-editor-page").then((m) => ({
    default: m.WorkflowEditorPage,
  })),
);

export const Route = createRoute({
  getParentRoute: () => rootRoute,
  path: "/workflows/$workflowId",
  staticData: { titleKey: "shell.navigation.workflows" },
  beforeLoad: () => requireAuth(),
  component: WorkflowEditorRoute,
});

function WorkflowEditorRoute(): ReactElement {
  const { workflowId } = Route.useParams();
  return <WorkflowEditorPage key={workflowId} workflowId={workflowId} />;
}
