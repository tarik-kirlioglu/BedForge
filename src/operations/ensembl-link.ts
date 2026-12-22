import { toast } from "sonner";

import type { Assembly, GenomicRow, FileFormat, SpeciesConfig } from "../types/genomic";
import { getChromColumn, getStartColumn, getEndColumn, isZeroBased } from "../utils/format-helpers";
import { fromEnsemblChrom, toEnsemblChrom } from "../utils/chromosome";

/**
 * Open selected regions in the Ensembl Genome Browser, or in UCSC for assemblies
 * that Ensembl no longer shows.
 * Single region: direct link. Multiple: bounding region with 10% padding.
 * Both use 1-based inclusive coordinates.
 */
export function openInBrowser(
  rows: readonly GenomicRow[],
  format: FileFormat,
  species?: SpeciesConfig | null,
  assembly?: Assembly | null,
): void {
  if (rows.length === 0) {
    toast.error("No rows selected");
    return;
  }

  if (rows.length === 1) {
    const row = rows[0]!;
    const { chrom, start, end } = getEnsemblCoords(row, format);
    const url = getBrowserUrl(chrom, start, end, species, assembly);
    window.open(url, "_blank");
    return;
  }

  // Multiple rows: compute bounding region per chromosome
  const firstChrom = getChromValue(rows[0]!, format);
  const sameChrRows = rows.filter((r) => getChromValue(r, format) === firstChrom);

  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const row of sameChrRows) {
    const { start, end } = getEnsemblCoords(row, format);
    if (start < minStart) minStart = start;
    if (end > maxEnd) maxEnd = end;
  }

  // Add 10% padding
  const span = maxEnd - minStart;
  const padding = Math.round(span * 0.1);
  const paddedStart = Math.max(1, minStart - padding);
  const paddedEnd = maxEnd + padding;

  const ensemblChrom = toEnsemblChrom(firstChrom);
  const url = getBrowserUrl(ensemblChrom, paddedStart, paddedEnd, species, assembly);
  window.open(url, "_blank");

  if (sameChrRows.length < rows.length) {
    toast.info("Multiple chromosomes selected", {
      description: `Showing ${sameChrRows.length} regions on ${firstChrom}`,
    });
  }
}

/** Build a link to a 1-based region in a browser that shows the given assembly */
function getBrowserUrl(
  ensemblChrom: string,
  start: number,
  end: number,
  species?: SpeciesConfig | null,
  assembly?: Assembly | null,
): string {
  const config = species?.assemblies.find((a) => a.name === assembly);
  if (config?.ucscDb) {
    const region = `${fromEnsemblChrom(ensemblChrom, true)}:${start}-${end}`;
    return `https://genome.ucsc.edu/cgi-bin/hgTracks?db=${config.ucscDb}&position=${encodeURIComponent(region)}`;
  }
  const base = config?.browserBase ?? species?.browserBase ?? "https://www.ensembl.org";
  const browserSpecies = species?.browserSpecies ?? "Homo_sapiens";
  return `${base}/${browserSpecies}/Location/View?r=${encodeURIComponent(`${ensemblChrom}:${start}-${end}`)}`;
}

function getChromValue(row: GenomicRow, format: FileFormat): string {
  const col = getChromColumn(format);
  return String(row[col] ?? "");
}

/**
 * Get Ensembl 1-based inclusive coordinates from a row.
 */
function getEnsemblCoords(
  row: GenomicRow,
  format: FileFormat,
): { chrom: string; start: number; end: number } {
  const rawChrom = getChromValue(row, format);
  const chrom = toEnsemblChrom(rawChrom);
  const startCol = getStartColumn(format);
  const endCol = getEndColumn(format);

  if (isZeroBased(format)) {
    // BED 0-based half-open → Ensembl 1-based inclusive
    return {
      chrom,
      start: (Number(row[startCol]) || 0) + 1,
      end: Number(row[endCol]) || 0,
    };
  }
  // VCF/GFF3 already 1-based
  return {
    chrom,
    start: Number(row[startCol]) || 1,
    end: Number(row[endCol]) || 1,
  };
}
