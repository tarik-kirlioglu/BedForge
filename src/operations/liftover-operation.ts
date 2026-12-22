import { toast } from "sonner";

import { useFileStore } from "../stores/useFileStore";
import { useOperationStore } from "../stores/useOperationStore";
import { runBatchOperation } from "./operation-runner";
import { EnsemblApiError } from "../api/ensembl-client";
import { liftOverRegion } from "../api/liftover";
import { fromEnsemblChrom } from "../utils/chromosome";
import { getChromColumn, getStartColumn, getEndColumn, isZeroBased } from "../utils/format-helpers";
import type { LiftOverResult } from "../api/liftover";
import type { Assembly, FileFormat, GenomicRow } from "../types/genomic";

/** Return the row moved to its mapped location, in the file's own coordinate system */
function applyMapping(
  row: GenomicRow,
  mapped: LiftOverResult,
  format: FileFormat,
  useChrPrefix: boolean,
): GenomicRow {
  const startCol = getStartColumn(format);
  const endCol = getEndColumn(format);
  const updated: GenomicRow = {
    ...row,
    [getChromColumn(format)]: fromEnsemblChrom(mapped.chrom, useChrPrefix),
    [startCol]: isZeroBased(format) ? mapped.start - 1 : mapped.start,
  };
  // VCF has a single position column, so there is no end to write
  if (endCol !== startCol) updated[endCol] = mapped.end;
  return updated;
}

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
    const startCol = getStartColumn(format);
    const endCol = getEndColumn(format);

    const results = await runBatchOperation(rows, async (row) => {
      const start = Number(row[startCol] ?? 0);
      const end = startCol === endCol
        ? start + String(row.REF ?? "").length - 1
        : Number(row[endCol] ?? 0);

      try {
        return await liftOverRegion(
          String(row[getChromColumn(format)] ?? ""),
          start,
          end,
          sourceAssembly,
          targetAssembly,
          format,
          speciesName,
        );
      } catch (error) {
        // 400 means Ensembl does not know this region, so it has no equivalent
        if (error instanceof EnsemblApiError && error.status === 400) return null;
        throw error;
      }
    });

    if (useOperationStore.getState().isCancelled) {
      throw new Error("Cancelled. No rows were changed.");
    }
    const failedCount = rows.length - results.size;
    if (failedCount > 0) {
      throw new Error(`${failedCount} request${failedCount !== 1 ? "s" : ""} failed. No rows were changed, please try again.`);
    }
    if (useFileStore.getState().rows !== rows) {
      throw new Error("The table was edited during LiftOver. No rows were converted, please try again.");
    }

    const lifted: GenomicRow[] = [];
    for (const row of rows) {
      const mapped = results.get(row._index);
      if (mapped) lifted.push(applyMapping(row, mapped, format, useChrPrefix));
    }
    if (lifted.length === 0) {
      throw new Error(`No region has an equivalent in ${targetAssembly}. No rows were changed.`);
    }

    useFileStore.getState().applyChange({ rows: lifted, assembly: targetAssembly });

    const removedCount = rows.length - lifted.length;
    toast.success("LiftOver complete", {
      id: toastId,
      description: `${lifted.length} converted${removedCount > 0 ? `, ${removedCount} removed (no equivalent in ${targetAssembly})` : ""}`,
    });
  } catch (error) {
    toast.error("LiftOver failed", {
      id: toastId,
      description: error instanceof Error ? error.message : "Unknown error",
    });
    opStore.failOperation(String(error));
  } finally {
    unsubscribe();
    opStore.completeOperation();
  }
}
