import { useFileStore } from "../stores/useFileStore";
import { exportBed } from "./bed-exporter";
import type { BedFormat } from "../types/bed";
import type { GenomicRow } from "../types/genomic";

/** Export rows of the BED file open in the editor, with its header lines */
export function exportCurrentBed(rows: GenomicRow[]): string {
  const { fileFormat, columns, bedHeader, assembly, originalAssembly } = useFileStore.getState();
  return exportBed(rows, fileFormat as BedFormat, columns, bedHeader, assembly !== originalAssembly);
}
