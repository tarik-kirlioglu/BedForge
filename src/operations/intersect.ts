import { toast } from "sonner";

import { useFileStore } from "../stores/useFileStore";
import type { FileFormat, GenomicRow } from "../types/genomic";
import { getChromColumn, getStartColumn, getEndColumn, isZeroBased } from "../utils/format-helpers";

interface Interval {
  start: number;
  end: number;
}

interface IndexedInterval extends Interval {
  /** Largest end among this interval and all earlier ones in start order */
  maxEnd: number;
}

/**
 * Normalize an interval to half-open [start, end) for uniform overlap detection.
 * BED is already half-open. VCF (POS only) becomes [POS, POS+1). GFF3 (inclusive) becomes [start, end+1).
 */
function toHalfOpen(start: number, end: number, format: FileFormat): { start: number; end: number } {
  if (isZeroBased(format)) return { start, end };
  // 1-based inclusive → half-open: [start-1, end)
  return { start: start - 1, end };
}

/** Group and sort target intervals by chromosome for binary search */
function buildIndex(
  targets: GenomicRow[],
  format: FileFormat,
): Map<string, IndexedInterval[]> {
  const index = new Map<string, IndexedInterval[]>();
  const chromCol = getChromColumn(format);
  const startCol = getStartColumn(format);
  const endCol = getEndColumn(format);

  for (const row of targets) {
    const chrom = String(row[chromCol] ?? "");
    const rawStart = Number(row[startCol]);
    const rawEnd = Number(row[endCol]);
    if (!chrom || isNaN(rawStart) || isNaN(rawEnd)) continue;

    const iv = toHalfOpen(rawStart, rawEnd, format);

    if (!index.has(chrom)) {
      index.set(chrom, []);
    }
    index.get(chrom)!.push({ ...iv, maxEnd: iv.end });
  }

  // Sort by start, then carry the running maximum end. Ends alone are not sorted
  // when intervals nest, but maxEnd always is, so it is safe to binary search.
  for (const intervals of index.values()) {
    intervals.sort((a, b) => a.start - b.start);
    let maxEnd = -Infinity;
    for (const iv of intervals) {
      maxEnd = Math.max(maxEnd, iv.end);
      iv.maxEnd = maxEnd;
    }
  }

  return index;
}

/** Check if a query interval overlaps any interval in an indexed list */
function hasOverlap(
  intervals: IndexedInterval[],
  queryStart: number,
  queryEnd: number,
): boolean {
  // Find the first interval that ends after the query starts
  let lo = 0;
  let hi = intervals.length;

  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (intervals[mid]!.maxEnd <= queryStart) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  // Every later interval starts at or after this one, so it alone decides
  const first = intervals[lo];
  return first !== undefined && first.start < queryEnd;
}

/** Build a Set of "chrom:start:end" keys for exact match lookups */
function buildExactIndex(
  targets: GenomicRow[],
  format: FileFormat,
): Set<string> {
  const keys = new Set<string>();
  const chromCol = getChromColumn(format);
  const startCol = getStartColumn(format);
  const endCol = getEndColumn(format);

  for (const row of targets) {
    const chrom = String(row[chromCol] ?? "");
    const start = Number(row[startCol]);
    const end = Number(row[endCol]);
    if (!chrom || isNaN(start) || isNaN(end)) continue;
    keys.add(`${chrom}:${start}:${end}`);
  }

  return keys;
}

export type IntersectAction = "keep" | "remove";
export type MatchType = "overlap" | "exact";

/** Find which rows match (or don't) with target intervals */
export function findOverlaps(
  targets: GenomicRow[],
  targetFormat: FileFormat,
  matchType: MatchType = "overlap",
): { matching: Set<number>; nonMatching: Set<number> } {
  const store = useFileStore.getState();
  const mainFormat = store.fileFormat!;

  const chromCol = getChromColumn(mainFormat);
  const startCol = getStartColumn(mainFormat);
  const endCol = getEndColumn(mainFormat);

  const matching = new Set<number>();
  const nonMatching = new Set<number>();

  if (matchType === "exact") {
    const exactKeys = buildExactIndex(targets, targetFormat);

    for (const row of store.rows) {
      const chrom = String(row[chromCol] ?? "");
      const start = Number(row[startCol]);
      const end = Number(row[endCol]);
      const key = `${chrom}:${start}:${end}`;

      if (exactKeys.has(key)) {
        matching.add(row._index);
      } else {
        nonMatching.add(row._index);
      }
    }
  } else {
    const index = buildIndex(targets, targetFormat);

    for (const row of store.rows) {
      const chrom = String(row[chromCol] ?? "");
      const rawStart = Number(row[startCol]);
      const rawEnd = Number(row[endCol]);
      const iv = toHalfOpen(rawStart, rawEnd, mainFormat);

      const chromIntervals = index.get(chrom);
      if (chromIntervals && hasOverlap(chromIntervals, iv.start, iv.end)) {
        matching.add(row._index);
      } else {
        nonMatching.add(row._index);
      }
    }
  }

  return { matching, nonMatching };
}

/** Run intersect or subtract with overlap or exact matching */
export function runIntersect(
  action: IntersectAction,
  matchType: MatchType,
  targets: GenomicRow[],
  targetFormat: FileFormat,
): void {
  const store = useFileStore.getState();
  const { matching, nonMatching } = findOverlaps(targets, targetFormat, matchType);

  const toRemove = action === "keep" ? nonMatching : matching;

  if (toRemove.size === 0) {
    const matchLabel = matchType === "exact" ? "exact match" : "overlap";
    const desc = action === "keep"
      ? `All rows have ${matchLabel} with the target`
      : `No rows have ${matchLabel} with the target`;
    toast.info("No rows affected", { description: desc });
    return;
  }

  const kept = store.rows.length - toRemove.size;
  store.deleteRows(toRemove);

  const actionLabel = action === "keep" ? "Intersect" : "Subtract";
  const matchLabel = matchType === "exact" ? " (exact)" : "";
  toast.success(`${actionLabel}${matchLabel} complete`, {
    description: `Kept ${kept} rows, removed ${toRemove.size}`,
  });
}

/** Pure variant: intersect/subtract rows without store access */
export function intersectRows(
  rows: GenomicRow[],
  format: FileFormat,
  targets: GenomicRow[],
  targetFormat: FileFormat,
  action: IntersectAction,
  matchType: MatchType,
): GenomicRow[] {
  const chromCol = getChromColumn(format);
  const startCol = getStartColumn(format);
  const endCol = getEndColumn(format);

  if (matchType === "exact") {
    const exactKeys = buildExactIndex(targets, targetFormat);
    return rows.filter((row) => {
      const key = `${String(row[chromCol] ?? "")}:${Number(row[startCol])}:${Number(row[endCol])}`;
      const matches = exactKeys.has(key);
      return action === "keep" ? matches : !matches;
    });
  }

  const index = buildIndex(targets, targetFormat);
  return rows.filter((row) => {
    const chrom = String(row[chromCol] ?? "");
    const rawStart = Number(row[startCol]);
    const rawEnd = Number(row[endCol]);
    const iv = toHalfOpen(rawStart, rawEnd, format);
    const chromIntervals = index.get(chrom);
    const matches = chromIntervals ? hasOverlap(chromIntervals, iv.start, iv.end) : false;
    return action === "keep" ? matches : !matches;
  });
}
