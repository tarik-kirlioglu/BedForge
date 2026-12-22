import { useFileStore } from "../stores/useFileStore";
import { getChromColumn, getStartColumn, getEndColumn } from "../utils/format-helpers";
import { findFailedRows } from "./failed-rows";
import type { FileFormat, GenomicRow } from "../types/genomic";

interface MatchedResults<T> {
  /** Results by the current `_index` of each row */
  results: Map<number, T>;
  /** Rows without a usable result, by current `_index` */
  failedRows: Set<number>;
  /** How many of the failed rows were edited, rather than having a failed request */
  editedCount: number;
}

/**
 * Match finished results with the rows now in the table.
 * Users can sort, edit or delete rows while requests are running, so results are
 * matched by row identity and only used if the region they were fetched for is unchanged.
 */
export function matchResultsToTable<T>(
  requestedRows: readonly GenomicRow[],
  results: ReadonlyMap<number, T>,
  format: FileFormat,
): MatchedResults<T> {
  findFailedRows(requestedRows, results); // Throws if every request failed

  const regionColumns = [getChromColumn(format), getStartColumn(format), getEndColumn(format), "REF"];
  const requested = new Map(requestedRows.map((row) => [row._rowId, row]));
  const matched: MatchedResults<T> = { results: new Map(), failedRows: new Set(), editedCount: 0 };

  for (const row of useFileStore.getState().rows) {
    const original = requested.get(row._rowId);
    if (!original) continue;

    const isEdited = regionColumns.some((col) => row[col] !== original[col]);
    if (isEdited) matched.editedCount++;
    if (isEdited || !results.has(original._index)) {
      matched.failedRows.add(row._index);
    } else {
      matched.results.set(row._index, results.get(original._index)!);
    }
  }

  if (matched.results.size === 0) {
    throw new Error("The rows changed while this was running, please try again.");
  }
  return matched;
}
