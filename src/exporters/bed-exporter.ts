import { getCurrentHeaderLines } from "./bed-header";
import type { BedFormat, BedHeader } from "../types/bed";
import { BED_COLUMNS, EMPTY_BED_HEADER, isBedFileColumn } from "../types/bed";
import type { GenomicRow } from "../types/genomic";

/**
 * Export GenomicRow array to BED text format.
 *
 * The file's own columns, including extra ones, are written as they were. Columns
 * added in BedForge (e.g. gc_content) follow them, with a `#` header naming all columns.
 * Files shorter than BED6 are then padded to BED6, because readers would take a
 * 4th field for the name and a 5th for the score.
 *
 * Original `track`, `browser` and `#` lines come first, minus anything edits made untrue.
 */
export function exportBed(
  rows: GenomicRow[],
  format: BedFormat,
  columns: string[],
  header: BedHeader = EMPTY_BED_HEADER,
  assemblyChanged = false,
): string {
  const hasAddedColumns = columns.some((col) => !isBedFileColumn(col));
  const standardColumns =
    hasAddedColumns && format !== "bed12" ? BED_COLUMNS.bed6 : BED_COLUMNS[format];
  const allColumns = [...new Set([...standardColumns, ...columns])];

  const headerLines = getCurrentHeaderLines(header, allColumns.length, assemblyChanged);
  if (hasAddedColumns) headerLines.push(`#${allColumns.join("\t")}`);
  return [...headerLines, ...rows.map((row) => formatRow(row, allColumns))].join("\n");
}

function formatRow(row: GenomicRow, columns: string[]): string {
  return columns
    .map((col) => String(row[col] ?? (col === "score" ? 0 : ".")))
    .join("\t");
}
