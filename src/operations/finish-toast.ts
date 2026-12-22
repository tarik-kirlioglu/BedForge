import { toast } from "sonner";

import { useSelectionStore } from "../stores/useSelectionStore";
import { describeFailedRows } from "./failed-rows";

interface FinishedOperation {
  toastId: string | number;
  title: string;
  /** What was achieved, e.g. "3 annotated, 1 intergenic" */
  summary: string;
  failedRows: Set<number>;
  /** How many of the failed rows were edited while the operation was running */
  editedCount: number;
  /** What failing means for a row, e.g. "not annotated" */
  failureOutcome: string;
}

/**
 * Tell the user how an Ensembl operation in the editor ended.
 * Failed rows become the selection, so they are visible and easy to run again.
 */
export function showFinishedToast(operation: FinishedOperation): void {
  const { toastId, title, summary, failedRows, editedCount, failureOutcome } = operation;
  let reason = "Ensembl request failed";
  if (editedCount > 0) {
    reason = editedCount === failedRows.size ? "edited while running" : `${reason} or edited while running`;
  }
  const failure = describeFailedRows(failedRows.size, failureOutcome, reason);

  if (!failure) {
    toast.success(title, { id: toastId, description: summary });
    return;
  }

  useSelectionStore.getState().setSelectedRows(failedRows);
  toast.warning(title, {
    id: toastId,
    description: `${summary}. ${failure}, now selected.`,
  });
}
