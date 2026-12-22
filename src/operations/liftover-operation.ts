import { toast } from "sonner";

import { useFileStore } from "../stores/useFileStore";
import { useOperationStore } from "../stores/useOperationStore";
import { runBatchOperation } from "./operation-runner";
import { collectLiftedRows, liftOverRow } from "./liftover-rows";
import type { Assembly, FileFormat } from "../types/genomic";

/**
 * Convert the whole file from source to target assembly.
 *
 * A file has a single assembly, so this is all-or-nothing: rows without an
 * equivalent in the target are removed, and if any request fails or the user
 * cancels, nothing changes. Leaving some rows behind would mix two assemblies.
 */
export async function runLiftOver(
  sourceAssembly: Assembly,
  targetAssembly: Assembly,
  useChrPrefix: boolean,
  format: FileFormat,
  speciesName = "human",
): Promise<void> {
  const rows = useFileStore.getState().rows;
  if (rows.length === 0) return;

  const opStore = useOperationStore.getState();
  opStore.startOperation(`LiftOver to ${targetAssembly}`, rows.length);

  const toastId = toast.loading(`LiftOver to ${targetAssembly}`, {
    description: `0 / ${rows.length} regions`,
  });

  // Watch progress
  const unsubscribe = useOperationStore.subscribe((state) => {
    toast.loading(`LiftOver to ${targetAssembly}`, {
      id: toastId,
      description: `${state.progress.completed} / ${state.progress.total} regions`,
    });
  });

  try {
    const results = await runBatchOperation(rows, (row) =>
      liftOverRow(row, { sourceAssembly, targetAssembly, format, useChrPrefix, speciesName }),
    );

    if (useOperationStore.getState().isCancelled) {
      throw new Error("Cancelled.");
    }
    const lifted = collectLiftedRows(rows, results, targetAssembly);
    if (useFileStore.getState().rows !== rows) {
      throw new Error("The table was edited during LiftOver, please try again.");
    }

    useFileStore.getState().applyChange({ rows: lifted, assembly: targetAssembly });

    const removedCount = rows.length - lifted.length;
    toast.success("LiftOver complete", {
      id: toastId,
      description: `${lifted.length} converted${removedCount > 0 ? `, ${removedCount} removed (no clear equivalent in ${targetAssembly})` : ""}`,
    });
  } catch (error) {
    toast.error("LiftOver failed", {
      id: toastId,
      description: `${error instanceof Error ? error.message : "Unknown error."} No rows were converted.`,
    });
    opStore.failOperation(String(error));
  } finally {
    unsubscribe();
    opStore.completeOperation();
  }
}
