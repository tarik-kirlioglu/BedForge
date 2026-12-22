import type { BedFormat } from "../types/bed";
import { BED_COLUMNS, isBedFileColumn } from "../types/bed";
import type { GenomicRow } from "../types/genomic";

/**
 * Export GenomicRow array to BED text format.
 *
 * The file's own columns, including extra ones, are written as they were. Columns
 * added in BedForge (e.g. gc_content) follow them, with a `#` header naming all columns.
 * Files shorter than BED6 are then padded to BED6, because readers would take a
 * 4th field for the name and a 5th for the score.
 */
export function exportBed(rows: GenomicRow[], format: BedFormat, columns: string[]): string {
  const hasAddedColumns = columns.some((col) => !isBedFileColumn(col));
  const standardColumns =
    hasAddedColumns && format !== "bed12" ? BED_COLUMNS.bed6 : BED_COLUMNS[format];
  const allColumns = [...new Set([...standardColumns, ...columns])];

  const lines = rows.map((row) => formatRow(row, allColumns));
  if (hasAddedColumns) lines.unshift(`#${allColumns.join("\t")}`);
  return lines.join("\n");
}

function formatRow(row: GenomicRow, columns: string[]): string {
  return columns
    .map((col) => String(row[col] ?? (col === "score" ? 0 : ".")))
    .join("\t");
}
