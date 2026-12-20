// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** Context shared with custom nodes: model catalog + data updater. */

import { createContext, useContext } from "react";

import type { CatalogEntry, WorkflowNodeData } from "../types";

export interface NodeContextValue {
  catalog: CatalogEntry[];
  updateNodeData: (nodeId: string, patch: Partial<WorkflowNodeData>) => void;
  /** Nodes that accept the kind currently being dragged from a port. */
  highlightedIds: Set<string>;
}

export const NodeContext = createContext<NodeContextValue | null>(null);

export function useNodeContext(): NodeContextValue {
  const value = useContext(NodeContext);
  if (!value) throw new Error("NodeContext missing");
  return value;
}
