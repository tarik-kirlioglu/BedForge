import { EnsemblApiError } from "../api/ensembl-client";
import { liftOverRegion } from "../api/liftover";
import { fromEnsemblChrom } from "../utils/chromosome";
import { getChromColumn, getStartColumn, getEndColumn, isZeroBased } from "../utils/format-helpers";
import type { Assembly, FileFormat, GenomicRow } from "../types/genomic";

export interface LiftOverOptions {
  sourceAssembly: Assembly;
  targetAssembly: Assembly;
  format: FileFormat;
  useChrPrefix: boolean;
  speciesName: string;
}

/**
 * Convert one row to the target assembly.
 * Returns null when the row has no equivalent there; throws when the request fails.
 */
export async function liftOverRow(
  row: GenomicRow,
  options: LiftOverOptions,
): Promise<GenomicRow | null> {
  const { sourceAssembly, targetAssembly, format, useChrPrefix, speciesName } = options;
  const chromCol = getChromColumn(format);
  const startCol = getStartColumn(format);
  const endCol = getEndColumn(format);
  const hasEndColumn = endCol !== startCol; // VCF has only POS

  const start = Number(row[startCol] ?? 0);
  const end = hasEndColumn
    ? Number(row[endCol] ?? 0)
    : start + String(row.REF ?? "").length - 1;

  try {
    const mapped = await liftOverRegion(
      String(row[chromCol] ?? ""), start, end, sourceAssembly, targetAssembly, format, speciesName,
    );
    if (!mapped) return null;

    const updated: GenomicRow = {
      ...row,
      [chromCol]: fromEnsemblChrom(mapped.chrom, useChrPrefix),
      [startCol]: isZeroBased(format) ? mapped.start - 1 : mapped.start,
    };
    if (hasEndColumn) updated[endCol] = mapped.end;
    return updated;
  } catch (error) {
    // 400 means Ensembl does not know this region, so it has no equivalent
    if (error instanceof EnsemblApiError && error.status === 400) return null;
    throw error;
  }
}

/**
 * Collect converted rows in their original order, leaving out those with no equivalent.
 * Throws if any row has no result (its request failed) or nothing could be converted,
 * because keeping such rows would mix two assemblies in one file.
 */
export function collectLiftedRows(
  rows: GenomicRow[],
  results: Map<number, GenomicRow | null>,
  targetAssembly: Assembly,
): GenomicRow[] {
  const failedCount = rows.length - results.size;
  if (failedCount > 0) {
    throw new Error(`${failedCount} request${failedCount !== 1 ? "s" : ""} failed, please try again.`);
  }

  const lifted = rows
    .map((row) => results.get(row._index))
    .filter((row): row is GenomicRow => !!row);
  if (lifted.length === 0 && rows.length > 0) {
    throw new Error(`No region has an equivalent in ${targetAssembly}.`);
  }
  return lifted;
}
