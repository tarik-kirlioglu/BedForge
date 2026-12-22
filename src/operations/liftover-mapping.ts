import { fromEnsemblChrom } from "../utils/chromosome";
import { getChromColumn, getStartColumn, getEndColumn, isZeroBased } from "../utils/format-helpers";
import type { LiftOverSegment } from "../api/liftover";
import type { FileFormat, GenomicRow } from "../types/genomic";

/**
 * Share of a region that must map, and share of the resulting region that must come
 * from it. 0.95 matches the default of UCSC liftOver.
 */
const MIN_MATCH = 0.95;

const COMPLEMENT: Record<string, string> = {
  A: "T", C: "G", G: "C", T: "A", N: "N", a: "t", c: "g", g: "c", t: "a", n: "n",
};

const segmentLength = (segment: LiftOverSegment): number => segment.end - segment.start + 1;

/** Keep the pieces on the chromosome and strand that hold most of the region */
function pickMainSegments(segments: LiftOverSegment[]): LiftOverSegment[] {
  const groups = new Map<string, { length: number; segments: LiftOverSegment[] }>();
  for (const segment of segments) {
    const key = `${segment.mappedChrom}:${segment.mappedStrand}`;
    const group = groups.get(key) ?? { length: 0, segments: [] };
    group.length += segmentLength(segment);
    group.segments.push(segment);
    groups.set(key, group);
  }
  const [main] = [...groups.values()].sort((a, b) => b.length - a.length);
  return main?.segments ?? [];
}

/** Map one 1-based position, or return null if it is missing in the target */
function mapPosition(segments: LiftOverSegment[], position: number): number | null {
  const segment = segments.find((s) => s.start <= position && position <= s.end);
  if (!segment) return null;
  const offset = position - segment.start;
  return segment.mappedStrand === 1 ? segment.mappedStart + offset : segment.mappedEnd - offset;
}

/** Map a BED interval by its first and last base */
function mapBedInterval(
  segments: LiftOverSegment[],
  start: number,
  end: number,
): { start: number; end: number } | null {
  const first = mapPosition(segments, start + 1);
  const last = mapPosition(segments, end);
  if (first === null || last === null) return null;
  return { start: Math.min(first, last) - 1, end: Math.max(first, last) };
}

function parseList(value: unknown): number[] {
  return String(value ?? "").split(",").filter((part) => part !== "").map(Number);
}

/** Write numbers as a list, with a trailing comma if the original had one */
function formatList(values: number[], original: unknown): string {
  return values.join(",") + (String(original ?? "").endsWith(",") ? "," : "");
}

/** Convert the thick region and blocks of a BED12 row whose start and end are already converted */
function convertBed12Fields(
  row: GenomicRow,
  converted: GenomicRow,
  segments: LiftOverSegment[],
): GenomicRow | null {
  const oldStart = Number(row.chromStart);
  const newStart = Number(converted.chromStart);
  const newEnd = Number(converted.chromEnd);
  const result = { ...converted };

  if (typeof row.thickStart === "number" && typeof row.thickEnd === "number") {
    // An empty thick region marks a non-coding transcript
    const thick = row.thickStart === row.thickEnd
      ? { start: newStart, end: newStart }
      : mapBedInterval(segments, row.thickStart, row.thickEnd);
    if (!thick) return null;
    result.thickStart = thick.start;
    result.thickEnd = thick.end;
  }

  const sizes = parseList(row.blockSizes);
  const starts = parseList(row.blockStarts);
  if (sizes.length === 0 && starts.length === 0) return result;
  if (sizes.length !== starts.length) return null;

  const blocks: Array<{ start: number; end: number }> = [];
  for (const [i, size] of sizes.entries()) {
    const start = oldStart + starts[i]!;
    const block = mapBedInterval(segments, start, start + size);
    if (!block) return null;
    blocks.push(block);
  }
  blocks.sort((a, b) => a.start - b.start);
  // BED12 requires blocks to reach both ends of the region
  if (blocks[0]!.start !== newStart || blocks.at(-1)!.end !== newEnd) return null;

  result.blockSizes = formatList(blocks.map((b) => b.end - b.start), row.blockSizes);
  result.blockStarts = formatList(blocks.map((b) => b.start - newStart), row.blockStarts);
  return result;
}

function reverseComplement(sequence: string): string {
  return [...sequence].reverse().map((base) => COMPLEMENT[base]!).join("");
}

/** Rewrite alleles for the opposite strand. Only possible for substitutions without the reference. */
function flipAlleles(row: GenomicRow): Pick<GenomicRow, "REF" | "ALT"> | null {
  const ref = String(row.REF);
  const alts = String(row.ALT).split(",");
  const isSubstitution = [ref, ...alts].every(
    (allele) => allele === "." || (/^[ACGTN]+$/i.test(allele) && allele.length === ref.length),
  );
  if (ref === "." || !isSubstitution) return null;
  return {
    REF: reverseComplement(ref),
    ALT: alts.map((alt) => (alt === "." ? alt : reverseComplement(alt))).join(","),
  };
}

/**
 * Apply an Ensembl assembly mapping to a row.
 * @param regionLength - Length of the row's region in bases
 * @returns The converted row, or null if it has no clear equivalent in the target assembly
 */
export function applyLiftOver(
  row: GenomicRow,
  allSegments: LiftOverSegment[],
  regionLength: number,
  format: FileFormat,
  useChrPrefix: boolean,
): GenomicRow | null {
  const segments = pickMainSegments(allSegments);
  if (segments.length === 0 || regionLength <= 0) return null;

  const start = Math.min(...segments.map((s) => s.mappedStart));
  const end = Math.max(...segments.map((s) => s.mappedEnd));
  const mappedLength = segments.reduce((sum, s) => sum + segmentLength(s), 0);
  if (mappedLength < MIN_MATCH * Math.max(regionLength, end - start + 1)) return null;

  const { mappedChrom, mappedStrand } = segments[0]!;
  const isFlipped = mappedStrand === -1;
  const converted: GenomicRow = {
    ...row,
    [getChromColumn(format)]: fromEnsemblChrom(mappedChrom, useChrPrefix),
    [getStartColumn(format)]: isZeroBased(format) ? start - 1 : start,
  };

  if (format === "vcf") {
    // REF must still be one contiguous sequence
    if (segments.length > 1 || mappedLength !== regionLength) return null;
    if (!isFlipped) return converted;
    const alleles = flipAlleles(row);
    return alleles && { ...converted, ...alleles };
  }

  converted[getEndColumn(format)] = end;
  if (isFlipped) {
    if (row.strand === "+") converted.strand = "-";
    if (row.strand === "-") converted.strand = "+";
  }
  return format === "bed12" ? convertBed12Fields(row, converted, segments) : converted;
}
