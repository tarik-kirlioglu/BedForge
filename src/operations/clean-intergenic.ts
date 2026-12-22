import { toast } from "sonner";

import { useFileStore } from "../stores/useFileStore";
import { useOperationStore } from "../stores/useOperationStore";
import { findFailedRows } from "./failed-rows";
import { showFinishedToast } from "./finish-toast";
import { runBatchOperation } from "./operation-runner";
import { getGeneOverlaps } from "../api/overlap";
import { getChromColumn, getStartColumn, getEndColumn } from "../utils/format-helpers";
import type { Assembly, FileFormat, GenomicRow } from "../types/genomic";

/**
 * Remove intergenic regions — rows that don't overlap any gene.
 */
export async function runCleanIntergenic(
  targetRows: GenomicRow[],
  assembly: Assembly,
  _useChrPrefix: boolean,
  format: FileFormat,
  speciesName = "human",
): Promise<void> {
  if (targetRows.length === 0) return;

  const opStore = useOperationStore.getState();
  opStore.startOperation("Clean Intergenic", targetRows.length);

  const toastId = toast.loading("Checking gene overlaps...", {
    description: `0 / ${targetRows.length} regions`,
  });

  const unsubscribe = useOperationStore.subscribe((state) => {
    toast.loading("Checking gene overlaps...", {
      id: toastId,
      description: `${state.progress.completed} / ${state.progress.total} regions`,
    });
  });

  try {
    const chromCol = getChromColumn(format);
    const startCol = getStartColumn(format);
    const endCol = getEndColumn(format);

    const results = await runBatchOperation(targetRows, async (row) => {
      const chrom = String(row[chromCol] ?? "");
      const start = Number(row[startCol] ?? 0);
      const end = startCol === endCol
        ? start + String(row.REF ?? "").length - 1
        : Number(row[endCol] ?? 0);

      const genes = await getGeneOverlaps(chrom, start, end, assembly, format, speciesName);
      return genes.length > 0; // true = genic, false = intergenic
    });

    const failedRows = findFailedRows(targetRows, results);

    // Collect intergenic row indices for deletion
    const intergenicIndices = new Set<number>();
    for (const [index, isGenic] of results) {
      if (!isGenic) {
        intergenicIndices.add(index);
      }
    }

    if (intergenicIndices.size > 0) {
      useFileStore.getState().deleteRows(intergenicIndices);
    }

    const genicCount = results.size - intergenicIndices.size;
    showFinishedToast({
      toastId,
      title: "Intergenic cleanup complete",
      summary: `Kept ${genicCount} genic region${genicCount !== 1 ? "s" : ""}, removed ${intergenicIndices.size} intergenic`,
      failedRows,
      failureOutcome: "kept unchecked",
    });
  } catch (error) {
    toast.error("Intergenic cleanup failed", {
      id: toastId,
      description: error instanceof Error ? error.message : "Unknown error",
    });
    opStore.failOperation(String(error));
  } finally {
    unsubscribe();
    opStore.completeOperation();
  }
}
