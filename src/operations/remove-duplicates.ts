import { toast } from "sonner";

import { useFileStore } from "../stores/useFileStore";
import { isBedFamily } from "../utils/format-helpers";
import type { FileFormat, GenomicRow } from "../types/genomic";

/** Columns that together identify a record; coordinates alone only suffice for BED */
function getIdentityColumns(format: FileFormat): string[] {
  if (isBedFamily(format)) return ["chrom", "chromStart", "chromEnd"];
  if (format === "vcf") return ["CHROM", "POS", "REF", "ALT"];
  return ["seqid", "type", "start", "end", "strand", "attributes"];
}

/** Build a duplicate-detection key (tab-joined: fields never contain tabs) */
function buildKey(row: GenomicRow, columns: string[]): string {
  return columns.map((col) => String(row[col] ?? "")).join("\t");
}

/**
 * Remove duplicate rows. BED compares coordinates, VCF also REF/ALT,
 * GFF3 also type/strand/attributes.
 * Keeps the first occurrence, removes subsequent duplicates.
 */
export function runRemoveDuplicates(format: FileFormat): void {
  const store = useFileStore.getState();
  const seen = new Set<string>();
  const duplicateIndices = new Set<number>();
  const identityColumns = getIdentityColumns(format);

  for (const row of store.rows) {
    const key = buildKey(row, identityColumns);

    if (seen.has(key)) {
      duplicateIndices.add(row._index);
    } else {
      seen.add(key);
    }
  }

  if (duplicateIndices.size === 0) {
    toast.info("No duplicates found");
    return;
  }

  store.deleteRows(duplicateIndices);

  toast.success("Duplicates removed", {
    description: `Removed ${duplicateIndices.size} duplicate row${duplicateIndices.size !== 1 ? "s" : ""}`,
  });
}

/** Pure variant: remove duplicate rows (see getIdentityColumns for the rule per format) */
export function removeDuplicateRows(rows: GenomicRow[], format: FileFormat): GenomicRow[] {
  const seen = new Set<string>();
  const identityColumns = getIdentityColumns(format);
  const result: GenomicRow[] = [];

  for (const row of rows) {
    const key = buildKey(row, identityColumns);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(row);
    }
  }
  return result;
}
