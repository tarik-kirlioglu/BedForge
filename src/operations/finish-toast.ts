import { toast } from "sonner";

import { useSelectionStore } from "../stores/useSelectionStore";
import { describeFailedRows } from "./failed-rows";

interface FinishedOperation {
  toastId: string | number;
  title: string;
  /** What was achieved, e.g. "3 annotated, 1 intergenic" */
  summary: string;
  failedRows: Set<number>;
  /** What failing means for a row, e.g. "not annotated" */
  failureOutcome: string;
}

/**
 * Tell the user how an Ensembl operation in the editor ended.
 * Failed rows become the selection, so they are visible and easy to run again.
 */
export function showFinishedToast(operation: FinishedOperation): void {
  const { toastId, title, summary, failedRows, failureOutcome } = operation;
  const failure = describeFailedRows(failedRows.size, failureOutcome);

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
