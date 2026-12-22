import { getSequence } from "../api/sequence";
import { getGeneOverlaps } from "../api/overlap";

import { calculateGCContent } from "../utils/gc-calculator";
import {
  getChromColumn,
  getStartColumn,
  getEndColumn,
} from "../utils/format-helpers";

import { findFailedRows } from "./failed-rows";
import { collectLiftedRows, liftOverRow } from "./liftover-rows";
import type { LiftOverOptions } from "./liftover-rows";
import type { Assembly, FileFormat, GenomicRow } from "../types/genomic";

// ---------------------------------------------------------------------------
// Internal: store-free batch runner
// ---------------------------------------------------------------------------

interface IndexedItem {
  _index: number;
}

/**
 * Process items in concurrent chunks without any store dependency.
 * Progress and cancellation are driven by caller-provided callbacks.
 * Items whose request failed have no entry in the result. Throws if cancelled.
 */
async function runPureBatch<I extends IndexedItem, T>(
  items: readonly I[],
  processor: (item: I) => Promise<T>,
  onProgress: (completed: number, total: number) => void,
  isCancelled: () => boolean,
  concurrency = 5,
): Promise<Map<number, T>> {
  const results = new Map<number, T>();

  for (let i = 0; i < items.length; i += concurrency) {
    if (isCancelled()) break;

    const chunk = items.slice(i, i + concurrency);
    const chunkResults = await Promise.allSettled(
      chunk.map((item) => processor(item)),
    );

    chunkResults.forEach((result, j) => {
      const item = chunk[j];
      if (!item) return;
      if (result.status === "fulfilled") {
        results.set(item._index, result.value);
      }
    });

    onProgress(Math.min(i + concurrency, items.length), items.length);
  }

  if (isCancelled()) throw new Error("Cancelled");
  return results;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Compute the effective end coordinate for a row, handling VCF single-position. */
function effectiveEnd(
  row: GenomicRow,
  startCol: string,
  endCol: string,
): number {
  if (startCol === endCol) {
    // VCF: POS only — region spans REF length
    const start = Number(row[startCol] ?? 0);
    return start + String(row["REF"] ?? "").length - 1;
  }
  return Number(row[endCol] ?? 0);
}

// ---------------------------------------------------------------------------
// 1. Annotate Genes
// ---------------------------------------------------------------------------

/**
 * Annotate rows with gene names from Ensembl overlap API.
 * Returns new rows array, updated columns, and potentially upgraded format.
 * Pure function — no store or toast interaction.
 */
export async function batchAnnotateGenes(
  rows: GenomicRow[],
  columns: string[],
  assembly: Assembly,
  format: FileFormat,
  speciesName: string,
  onProgress: (completed: number, total: number) => void,
  isCancelled: () => boolean,
): Promise<{ rows: GenomicRow[]; columns: string[]; format: FileFormat; failedCount: number }> {
  const chromCol = getChromColumn(format);
  const startCol = getStartColumn(format);
  const endCol = getEndColumn(format);

  const results = await runPureBatch(
    rows,
    async (row) => {
      const chrom = String(row[chromCol] ?? "");
      const start = Number(row[startCol] ?? 0);
      const end = effectiveEnd(row, startCol, endCol);

      const genes = await getGeneOverlaps(chrom, start, end, assembly, format, speciesName);

      // Prefer protein_coding genes, then take all
      const proteinCoding = genes.filter((g) => g.biotype === "protein_coding");
      const relevant = proteinCoding.length > 0 ? proteinCoding : genes;

      // Deduplicate gene names
      const names = [
        ...new Set(
          relevant
            .map((g) => g.external_name)
            .filter((n): n is string => !!n && n.length > 0),
        ),
      ];

      return names.length > 0 ? names.join(",") : ".";
    },
    onProgress,
    isCancelled,
  );

  const failedCount = findFailedRows(rows, results).size;

  // Build new rows with gene names applied
  const hasNameColumn = columns.includes("name");
  const newColumns = hasNameColumn ? [...columns] : [...columns, "name"];

  let newFormat = format;
  if (!hasNameColumn && format === "bed3") {
    newFormat = "bed4";
  }

  const newRows = rows.map((row) => {
    const geneName = results.get(row._index);
    if (geneName === undefined) return row;
    return { ...row, name: geneName };
  });

  return { rows: newRows, columns: newColumns, format: newFormat, failedCount };
}

// ---------------------------------------------------------------------------
// 2. GC Content
// ---------------------------------------------------------------------------

/**
 * Calculate GC content for rows via Ensembl sequence API.
 * Returns new rows with "gc_content" column and updated column list.
 * Pure function — no store or toast interaction.
 */
export async function batchGCContent(
  rows: GenomicRow[],
  columns: string[],
  assembly: Assembly,
  format: FileFormat,
  speciesName: string,
  onProgress: (completed: number, total: number) => void,
  isCancelled: () => boolean,
): Promise<{ rows: GenomicRow[]; columns: string[]; failedCount: number }> {
  const chromCol = getChromColumn(format);
  const startCol = getStartColumn(format);
  const endCol = getEndColumn(format);

  const results = await runPureBatch(
    rows,
    async (row) => {
      const chrom = String(row[chromCol] ?? "");
      const start = Number(row[startCol] ?? 0);
      const end = effectiveEnd(row, startCol, endCol);

      const sequence = await getSequence(
        chrom,
        start,
        end,
        assembly,
        format,
        speciesName,
      );
      return calculateGCContent(sequence);
    },
    onProgress,
    isCancelled,
  );

  const failedCount = findFailedRows(rows, results).size;

  // Build new rows with gc_content column
  const newColumns = columns.includes("gc_content")
    ? [...columns]
    : [...columns, "gc_content"];

  const newRows = rows.map((row) => {
    const gcValue = results.get(row._index);
    if (gcValue === undefined) return row;
    return { ...row, gc_content: `${(gcValue * 100).toFixed(1)}%` };
  });

  return { rows: newRows, columns: newColumns, failedCount };
}

// ---------------------------------------------------------------------------
// 3. LiftOver
// ---------------------------------------------------------------------------

/**
 * Convert all rows to another assembly via the Ensembl mapping API.
 * Rows with no equivalent are left out. Throws if any request fails or the run is
 * cancelled, so a file never ends up with coordinates from two assemblies.
 * Pure function — no store or toast interaction.
 */
export async function batchLiftOver(
  rows: GenomicRow[],
  options: LiftOverOptions,
  onProgress: (completed: number, total: number) => void,
  isCancelled: () => boolean,
): Promise<GenomicRow[]> {
  const results = await runPureBatch(
    rows,
    (row) => liftOverRow(row, options),
    onProgress,
    isCancelled,
  );
  return collectLiftedRows(rows, results, options.targetAssembly);
}

// ---------------------------------------------------------------------------
// 4. Clean Intergenic
// ---------------------------------------------------------------------------

/**
 * Remove intergenic rows — keep only rows that overlap at least one gene.
 * Rows whose request failed are kept and counted in `failedCount`.
 * Pure function — no store or toast interaction.
 */
export async function batchCleanIntergenic(
  rows: GenomicRow[],
  assembly: Assembly,
  format: FileFormat,
  speciesName: string,
  onProgress: (completed: number, total: number) => void,
  isCancelled: () => boolean,
): Promise<{ rows: GenomicRow[]; failedCount: number }> {
  const chromCol = getChromColumn(format);
  const startCol = getStartColumn(format);
  const endCol = getEndColumn(format);

  const results = await runPureBatch(
    rows,
    async (row) => {
      const chrom = String(row[chromCol] ?? "");
      const start = Number(row[startCol] ?? 0);
      const end = effectiveEnd(row, startCol, endCol);

      const genes = await getGeneOverlaps(
        chrom,
        start,
        end,
        assembly,
        format,
        speciesName,
      );
      return genes.length > 0; // true = genic, false = intergenic
    },
    onProgress,
    isCancelled,
  );

  return {
    failedCount: findFailedRows(rows, results).size,
    rows: rows.filter((row) => results.get(row._index) !== false),
  };
}
