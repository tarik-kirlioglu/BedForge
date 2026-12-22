import type { BedFormat } from "../types/bed";
import { BED_COLUMNS } from "../types/bed";
import type { GenomicRow } from "../types/genomic";

/**
 * Export GenomicRow array to BED text format.
 *
 * Columns that are not part of the format (e.g. gc_content) are written after the
 * standard ones, with a `#` header naming them. BED3/BED4 are then padded to BED6,
 * because readers would take a 4th field for the name and a 5th for the score.
 */
export function exportBed(rows: GenomicRow[], format: BedFormat, columns: string[]): string {
  const extraColumns = columns.filter((col) => !BED_COLUMNS[format].includes(col));
  if (extraColumns.length === 0) {
    return rows.map((row) => formatRow(row, BED_COLUMNS[format])).join("\n");
  }

  const standardColumns = format === "bed12" ? BED_COLUMNS.bed12 : BED_COLUMNS.bed6;
  const allColumns = [...new Set([...standardColumns, ...extraColumns])];
  return [
    `#${allColumns.join("\t")}`,
    ...rows.map((row) => formatRow(row, allColumns)),
  ].join("\n");
}

function formatRow(row: GenomicRow, columns: string[]): string {
  return columns
    .map((col) => String(row[col] ?? (col === "score" ? 0 : ".")))
    .join("\t");
}
