// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

/** Workflows grid dashboard: list, create, rename, multi-select delete. */

import { PlusSignIcon, TrashIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

import { createWorkflow, deleteWorkflows, listWorkflows, renameWorkflow } from "./api";
import type { WorkflowSummary } from "./types";

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export function WorkflowsPage() {
  const navigate = useNavigate();
  const [workflows, setWorkflows] = useState<WorkflowSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setWorkflows(await listWorkflows());
      setError(null);
    } catch (loadError) {
      setError(String(loadError));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const createNew = useCallback(async () => {
    setBusy(true);
    try {
      const record = await createWorkflow(`Workflow ${new Date().toLocaleDateString()}`);
      await navigate({ to: "/workflows/$workflowId", params: { workflowId: record.id } });
    } catch (createError) {
      setError(String(createError));
    } finally {
      setBusy(false);
    }
  }, [navigate]);

  const toggleSelected = useCallback((id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const deleteSelected = useCallback(async () => {
    setBusy(true);
    try {
      await deleteWorkflows([...selected]);
      setSelected(new Set());
      await refresh();
    } catch (deleteError) {
      setError(String(deleteError));
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  }, [refresh, selected]);

  const commitRename = useCallback(
    async (id: string) => {
      const next = renameValue.trim();
      setRenamingId(null);
      if (!next) return;
      try {
        await renameWorkflow(id, next);
        await refresh();
      } catch (renameError) {
        setError(String(renameError));
      }
    },
    [refresh, renameValue],
  );

  const allSelected = useMemo(
    () => workflows != null && workflows.length > 0 && selected.size === workflows.length,
    [selected.size, workflows],
  );

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-4 p-6">
      <div className="flex items-center gap-3">
        <h1 className="text-lg font-semibold">Workflows</h1>
        {workflows && (
          <span className="text-xs text-muted-foreground">{workflows.length} saved</span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {selected.size > 0 && (
            <Button variant="outline" size="sm" onClick={() => setConfirmDelete(true)}>
              <HugeiconsIcon icon={TrashIcon} className="size-3.5" />
              Delete {selected.size}
            </Button>
          )}
          <Button size="sm" onClick={() => void createNew()} disabled={busy}>
            <HugeiconsIcon icon={PlusSignIcon} className="size-3.5" />
            New workflow
          </Button>
        </div>
      </div>

      {error && <p className="text-xs text-red-500">{error}</p>}

      {workflows == null ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" /> Loading workflows…
        </div>
      ) : workflows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          No workflows yet. Create one to start building a graph.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {workflows.map((workflow) => (
            <div
              key={workflow.id}
              className={cn(
                "group relative flex flex-col gap-2 rounded-xl border border-border bg-card p-4 shadow-sm transition-colors hover:border-primary/40",
                selected.has(workflow.id) && "ring-2 ring-primary/50",
              )}
            >
              <div className="flex items-start gap-2">
                <Checkbox
                  checked={selected.has(workflow.id)}
                  onCheckedChange={() => toggleSelected(workflow.id)}
                  aria-label={`Select ${workflow.name}`}
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() =>
                    void navigate({
                      to: "/workflows/$workflowId",
                      params: { workflowId: workflow.id },
                    })
                  }
                >
                  {renamingId === workflow.id ? (
                    <input
                      autoFocus
                      className="w-full rounded border border-input bg-background px-1.5 py-0.5 text-sm font-medium outline-none"
                      value={renameValue}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onBlur={() => void commitRename(workflow.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void commitRename(workflow.id);
                        if (event.key === "Escape") setRenamingId(null);
                      }}
                    />
                  ) : (
                    <span
                      className="block truncate text-sm font-medium"
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        setRenamingId(workflow.id);
                        setRenameValue(workflow.name);
                      }}
                      title="Double-click to rename"
                    >
                      {workflow.name}
                    </span>
                  )}
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Modified {formatWhen(workflow.updated_at)}
                  </span>
                </button>
                <button
                  type="button"
                  className="rounded p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-red-500"
                  aria-label={`Delete ${workflow.name}`}
                  onClick={() => {
                    setSelected(new Set([workflow.id]));
                    setConfirmDelete(true);
                  }}
                >
                  <HugeiconsIcon icon={TrashIcon} className="size-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary" className="text-[10px]">
                  {workflow.node_count} nodes
                </Badge>
                {workflow.node_types.map((nodeType) => (
                  <Badge key={nodeType} variant="outline" className="text-[10px] capitalize">
                    {nodeType}
                  </Badge>
                ))}
                {workflow.last_run_status && (
                  <Badge
                    className={cn(
                      "ml-auto text-[10px]",
                      workflow.last_run_status === "completed" &&
                        "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
                      workflow.last_run_status === "failed" && "bg-red-500/15 text-red-500",
                      workflow.last_run_status === "cancelled" &&
                        "bg-amber-400/15 text-amber-600 dark:text-amber-300",
                    )}
                  >
                    {workflow.last_run_status}
                  </Badge>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {workflows != null && workflows.length > 0 && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={allSelected}
            onCheckedChange={(checked) =>
              setSelected(checked ? new Set(workflows.map((w) => w.id)) : new Set())
            }
          />
          Select all
        </label>
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {selected.size} workflow(s)?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the selected workflows and their saved graphs. This
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void deleteSelected()} disabled={busy}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
