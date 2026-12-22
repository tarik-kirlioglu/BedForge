import { ensemblFetch } from "./ensembl-client";
import { toEnsemblChrom } from "../utils/chromosome";
import { toEnsemblStart, toEnsemblEnd } from "../utils/format-helpers";
import type { Assembly, FileFormat } from "../types/genomic";

interface MappedRegion {
  seq_region_name: string;
  start: number;
  end: number;
  strand: number;
  assembly: string;
}

interface LiftOverMapping {
  original: { start: number; end: number };
  mapped: MappedRegion;
}

interface LiftOverResponse {
  mappings: LiftOverMapping[];
}

/** A piece of the requested region and where it lies in the target. 1-based, inclusive. */
export interface LiftOverSegment {
  start: number;
  end: number;
  mappedChrom: string;
  mappedStart: number;
  mappedEnd: number;
  mappedStrand: 1 | -1;
}

/**
 * LiftOver a single region via Ensembl REST API.
 * Accepts BED-style 0-based half-open coords for BED, 1-based for VCF.
 * Returns every piece the region maps to, in Ensembl 1-based coords. Regions that
 * are split, partly missing or inverted in the target need all of them.
 */
export async function liftOverRegion(
  chrom: string,
  start: number,
  end: number,
  sourceAssembly: Assembly,
  targetAssembly: Assembly,
  format: FileFormat,
  speciesName = "human",
): Promise<LiftOverSegment[]> {
  const ensemblChrom = toEnsemblChrom(chrom);

  // Convert to Ensembl 1-based inclusive
  const ensemblStart = toEnsemblStart(start, format);
  const ensemblEnd = toEnsemblEnd(end, format);

  const path = `/map/${speciesName}/${sourceAssembly}/${ensemblChrom}:${ensemblStart}..${ensemblEnd}/${targetAssembly}?content-type=application/json`;

  const data = await ensemblFetch<LiftOverResponse>(path);

  return data.mappings.map(({ original, mapped }) => ({
    start: original.start,
    end: original.end,
    mappedChrom: mapped.seq_region_name,
    mappedStart: mapped.start,
    mappedEnd: mapped.end,
    mappedStrand: mapped.strand === -1 ? -1 : 1,
  }));
}
