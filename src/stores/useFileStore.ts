import { produce } from "immer";
import { create } from "zustand";
import { immer } from "zustand/middleware/immer";

import { EMPTY_BED_HEADER } from "../types/bed";
import type { BedHeader } from "../types/bed";
import type { Assembly, FileFormat, GenomicRow, SpeciesConfig } from "../types/genomic";
import type { Gff3Directive } from "../types/gff3";
import type { VcfMetaLine } from "../types/vcf";

/** Number of changes that can be undone */
const MAX_UNDO_STEPS = 20;

/**
 * Everything a change can affect. Restored together, because rows are only
 * meaningful (and exportable) with their columns, format and assembly.
 */
interface HistorySnapshot {
  rows: GenomicRow[];
  columns: string[];
  fileFormat: FileFormat | null;
  assembly: Assembly | null;
}

interface FileState {
  fileName: string | null;
  fileFormat: FileFormat | null;
  species: SpeciesConfig | null;
  assembly: Assembly | null;
  /** Assembly picked when the file was opened; differs from `assembly` after LiftOver */
  originalAssembly: Assembly | null;
  useChrPrefix: boolean;

  rows: GenomicRow[];
  columns: string[];
  vcfMeta: VcfMetaLine[];
  vcfSampleNames: string[];
  gff3Directives: Gff3Directive[];
  bedHeader: BedHeader;

  /** Past, current and redoable states; `history[historyIndex]` is always the current one */
  history: HistorySnapshot[];
  historyIndex: number;

  loadFile: (params: {
    fileName: string;
    fileFormat: FileFormat;
    rows: GenomicRow[];
    columns: string[];
    vcfMeta?: VcfMetaLine[];
    vcfSampleNames?: string[];
    gff3Directives?: Gff3Directive[];
    bedHeader?: BedHeader;
    useChrPrefix: boolean;
  }) => void;
  setSpeciesAndAssembly: (species: SpeciesConfig, assembly: Assembly) => void;
  updateCell: (rowIndex: number, colKey: string, value: string | number) => void;
  deleteRows: (indices: Set<number>) => void;
  updateRows: (updates: Array<{ index: number; row: Partial<GenomicRow> }>) => void;
  /** Apply a change made outside the store (e.g. by an operation) as one undo step */
  applyChange: (change: Partial<HistorySnapshot>) => void;
  addColumn: (name: string, values: Map<number, string>) => void;
  addRow: (afterIndex?: number) => void;
  undo: () => void;
  redo: () => void;
  reset: () => void;
}

function takeSnapshot(state: HistorySnapshot): HistorySnapshot {
  // No copying needed: Immer never mutates existing rows, it replaces changed ones
  const { rows, columns, fileFormat, assembly } = state;
  return { rows, columns, fileFormat, assembly };
}

/** Run a change and record its outcome as one undo step. No-op changes are not recorded. */
function recordChange(state: FileState, change: (draft: FileState) => void): FileState {
  const next = produce(state, change);
  if (next === state) return state;

  const history = [
    ...state.history.slice(0, state.historyIndex + 1),
    takeSnapshot(next),
  ].slice(-(MAX_UNDO_STEPS + 1)); // +1 for the current state
  return { ...next, history, historyIndex: history.length - 1 };
}

export const useFileStore = create<FileState>()(
  immer((set, get) => ({
    fileName: null,
    fileFormat: null,
    species: null,
    assembly: null,
    originalAssembly: null,
    useChrPrefix: true,

    rows: [],
    columns: [],
    vcfMeta: [],
    vcfSampleNames: [],
    gff3Directives: [],
    bedHeader: EMPTY_BED_HEADER,

    history: [],
    historyIndex: -1,

    loadFile: (params) =>
      set((state) => {
        state.fileName = params.fileName;
        state.fileFormat = params.fileFormat;
        state.rows = params.rows;
        state.columns = params.columns;
        state.vcfMeta = params.vcfMeta ?? [];
        state.vcfSampleNames = params.vcfSampleNames ?? [];
        state.gff3Directives = params.gff3Directives ?? [];
        state.bedHeader = params.bedHeader ?? EMPTY_BED_HEADER;
        state.originalAssembly = null;
        state.useChrPrefix = params.useChrPrefix;
        state.history = [{
          rows: params.rows,
          columns: params.columns,
          fileFormat: params.fileFormat,
          assembly: null,
        }];
        state.historyIndex = 0;
        state.species = null;
        state.assembly = null;
      }),

    setSpeciesAndAssembly: (species, assembly) =>
      set((state) => {
        state.species = species;
        state.assembly = assembly;
        state.originalAssembly = assembly;
        // The file is loaded before its assembly is picked, so label that first snapshot now
        for (const snapshot of state.history) {
          snapshot.assembly ??= assembly;
        }
      }),

    updateCell: (rowIndex, colKey, value) =>
      set(recordChange(get(), (state) => {
        const row = state.rows.find((r) => r._index === rowIndex);
        if (!row) return;
        row[colKey] = value;
      })),

    deleteRows: (indices) =>
      set(recordChange(get(), (state) => {
        state.rows = state.rows.filter((r) => !indices.has(r._index));
      })),

    updateRows: (updates) =>
      set(recordChange(get(), (state) => {
        for (const { index, row } of updates) {
          const target = state.rows.find((r) => r._index === index);
          if (target) {
            Object.assign(target, row);
          }
        }
      })),

    applyChange: (change) =>
      set(recordChange(get(), (state) => {
        Object.assign(state, change);
      })),

    addRow: (afterIndex) =>
      set(recordChange(get(), (state) => {
        const maxIndex = state.rows.reduce((max, r) => Math.max(max, r._index), -1);
        const newIndex = maxIndex + 1;
        const newRow: GenomicRow = {
          _index: newIndex,
          _rowId: `new-row-${Date.now()}`,
        };

        const isVcf = state.fileFormat === "vcf";
        const isGff3 = state.fileFormat === "gff3";
        for (const col of state.columns) {
          if (isVcf) {
            newRow[col] = col === "POS" ? 0 : ".";
          } else if (isGff3) {
            newRow[col] = (col === "start" || col === "end") ? 0 : ".";
          } else {
            if (col === "chromStart" || col === "chromEnd" || col === "score" ||
                col === "thickStart" || col === "thickEnd" || col === "blockCount") {
              newRow[col] = 0;
            } else {
              newRow[col] = ".";
            }
          }
        }

        if (afterIndex !== undefined) {
          const pos = state.rows.findIndex((r) => r._index === afterIndex);
          if (pos !== -1) {
            state.rows.splice(pos + 1, 0, newRow);
          } else {
            state.rows.push(newRow);
          }
        } else {
          state.rows.push(newRow);
        }
      })),

    addColumn: (name, values) =>
      set(recordChange(get(), (state) => {
        if (!state.columns.includes(name)) {
          state.columns.push(name);
        }
        for (const row of state.rows) {
          const val = values.get(row._index);
          if (val !== undefined) {
            row[name] = val;
          }
        }
      })),

    undo: () =>
      set((state) => {
        const snapshot = state.history[state.historyIndex - 1];
        if (!snapshot) return;
        state.historyIndex--;
        Object.assign(state, takeSnapshot(snapshot));
      }),

    redo: () =>
      set((state) => {
        const snapshot = state.history[state.historyIndex + 1];
        if (!snapshot) return;
        state.historyIndex++;
        Object.assign(state, takeSnapshot(snapshot));
      }),

    reset: () =>
      set((state) => {
        state.fileName = null;
        state.fileFormat = null;
        state.species = null;
        state.assembly = null;
        state.rows = [];
        state.columns = [];
        state.vcfMeta = [];
        state.vcfSampleNames = [];
        state.gff3Directives = [];
        state.bedHeader = EMPTY_BED_HEADER;
        state.originalAssembly = null;
        state.history = [];
        state.historyIndex = -1;
      }),
  })),
);
