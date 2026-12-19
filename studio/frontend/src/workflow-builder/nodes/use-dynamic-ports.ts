// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/**
 * Keeps React Flow's handle internals in sync when a node's port set changes
 * (e.g. after switching video models) and prunes edges attached to removed
 * handles so the graph never references a dead port.
 */

import { useReactFlow, useUpdateNodeInternals } from "@xyflow/react";
import { useEffect, useRef } from "react";

import type { PortSpec } from "./shared";

export function useDynamicPorts(nodeId: string, ports: PortSpec[]): void {
  const updateNodeInternals = useUpdateNodeInternals();
  const { getEdges, setEdges } = useReactFlow();
  const signature = ports.map((port) => port.id).join("|");
  const previous = useRef<string | null>(null);

  useEffect(() => {
    if (previous.current === signature) return;
    const first = previous.current === null;
    previous.current = signature;
    updateNodeInternals(nodeId);
    if (first) return;
    const valid = new Set(ports.map((port) => port.id));
    const stale = getEdges().filter(
      (edge) => edge.target === nodeId && edge.targetHandle != null && !valid.has(edge.targetHandle),
    );
    if (stale.length > 0) {
      const staleIds = new Set(stale.map((edge) => edge.id));
      setEdges((current) => current.filter((edge) => !staleIds.has(edge.id)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, nodeId]);
}
