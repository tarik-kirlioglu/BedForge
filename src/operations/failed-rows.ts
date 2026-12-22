import type { GenomicRow } from "../types/genomic";

/**
 * Find rows whose Ensembl request failed, i.e. that have no entry in `results`.
 * Throws if that is all of them, since the operation then achieved nothing.
 */
export function findFailedRows(
  rows: readonly GenomicRow[],
  results: ReadonlyMap<number, unknown>,
): Set<number> {
  const failed = new Set<number>();
  for (const row of rows) {
    if (!results.has(row._index)) failed.add(row._index);
  }
  if (rows.length > 0 && failed.size === rows.length) {
    throw new Error("Ensembl could not process any of the rows.");
  }
  return failed;
}

/**
 * Describe failed rows for the user, or return undefined if there are none.
 * @param outcome - What this means for the rows, e.g. "not annotated"
 */
export function describeFailedRows(
  count: number,
  outcome: string,
  reason = "Ensembl request failed",
): string | undefined {
  if (count === 0) return undefined;
  return `${count} row${count !== 1 ? "s" : ""} ${outcome} (${reason})`;
}
