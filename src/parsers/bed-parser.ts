import type { BedFormat, BedHeader } from "../types/bed";
import { BED_COLUMNS, extraBedColumn } from "../types/bed";
import type { GenomicRow } from "../types/genomic";

export interface BedParseResult {
  format: BedFormat;
  rows: GenomicRow[];
  columns: string[];
  header: BedHeader;
}

/** Parse BED file text into typed rows */
export function parseBed(text: string): BedParseResult {
  const lines = text.split("\n");
  const dataLines: string[] = [];
  const headerLines: string[] = [];

  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (!line.trim()) continue;
    if (/^(#|track|browser)/.test(line)) {
      if (dataLines.length === 0) headerLines.push(line);
      continue;
    }
    dataLines.push(line);
  }

  if (dataLines.length === 0) {
    return { format: "bed3", rows: [], columns: BED_COLUMNS.bed3, header: { lines: headerLines, columnCount: 3 } };
  }

  const format = detectBedFormatFromLine(dataLines[0]!);
  const standardCount = BED_COLUMNS[format].length;
  const extraColumns = splitFields(dataLines[0]!)
    .slice(standardCount)
    .map((_, i) => getExtraColumnName(format, standardCount + i + 1));
  const columns = [...BED_COLUMNS[format], ...extraColumns];
  const rows: GenomicRow[] = [];

  for (let i = 0; i < dataLines.length; i++) {
    const line = dataLines[i]!;
    const cols = splitFields(line);

    if (cols.length < 3) continue;

    const row: GenomicRow = {
      _index: i,
      _rowId: `${cols[0]}:${cols[1]}-${cols[2]}:${i}`,
      chrom: cols[0]!,
      chromStart: parseInt(cols[1]!, 10),
      chromEnd: parseInt(cols[2]!, 10),
    };

    if (format === "bed4" || format === "bed6" || format === "bed12") {
      row.name = cols[3] ?? ".";
    }
    if (format === "bed6" || format === "bed12") {
      row.score = parseNumberOrText(cols[4]);
      row.strand = cols[5] ?? ".";
    }
    if (format === "bed12") {
      row.thickStart = parseNumberOrText(cols[6]);
      row.thickEnd = parseNumberOrText(cols[7]);
      row.itemRgb = cols[8] ?? "0,0,0";
      row.blockCount = parseNumberOrText(cols[9]);
      row.blockSizes = cols[10] ?? "";
      row.blockStarts = cols[11] ?? "";
    }

    extraColumns.forEach((column, j) => {
      const value = cols[standardCount + j];
      row[column] = column === "score" ? parseNumberOrText(value) : value ?? ".";
    });

    rows.push(row);
  }

  return { format, rows, columns, header: { lines: headerLines, columnCount: columns.length } };
}

/** Split a line into fields. Supports both tab and space delimiters. */
function splitFields(line: string): string[] {
  return line.includes("\t") ? line.split("\t") : line.split(/\s+/);
}

/** BED5 is handled as BED4 plus a score; any other extra column is named by position */
function getExtraColumnName(format: BedFormat, position: number): string {
  return format === "bed4" ? "score" : extraBedColumn(position);
}

/** Parse a number, but keep text that would not be written back the same (e.g. "." or "5.10") */
function parseNumberOrText(text: string | undefined): number | string {
  if (!text) return 0;
  const value = Number(text);
  return String(value) === text ? value : text;
}

function detectBedFormatFromLine(line: string): BedFormat {
  const count = splitFields(line).length;
  if (count >= 12) return "bed12";
  if (count >= 6) return "bed6";
  if (count >= 4) return "bed4";
  return "bed3";
}
