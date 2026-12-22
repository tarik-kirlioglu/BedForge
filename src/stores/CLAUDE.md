# stores/

Zustand stores for application state management.

## Module Structure

| File | Purpose |
|------|---------|
| `useFileStore.ts` | Central store: rows, file metadata, format, species, assembly, useChrPrefix, undo/redo history, VCF meta, GFF3 directives. Actions: loadFile, setSpeciesAndAssembly, updateCell, deleteRows, updateRows, applyChange, addColumn, addRow, undo, redo, reset |
| `useSelectionStore.ts` | Row/cell selection: `selectedRowIndices` (Set), `activeCell`, toggle/range/selectAll/clear |
| `useOperationStore.ts` | Running operation state: isRunning, operationName, progress {completed, total}, isCancelled |
| `useSearchStore.ts` | Search/Find state: isOpen, query, matchIndices, currentMatchIndex. Actions: open, close, setQuery, setMatches, nextMatch, prevMatch |
| `useBatchStore.ts` | Batch mode state: isActive, step (files/operation/processing/done), files[], fileFormat, species, assembly, pipeline (BatchPipelineStep[]), isRunning, progress, results[]. Actions: enterBatchMode, exitBatchMode, addFiles, removeFile, addPipelineStep, removePipelineStep, reorderPipeline, startProcessing, cancelProcessing, exportZip. Contains `applyOperation()` dispatcher for all pure operation variants. Pipeline: chains multiple operations sequentially per file, threading rows/columns/format through each step |

## Rules

- All stores use Zustand's `create`. `useFileStore` uses Immer middleware for ergonomic immutable updates. `useBatchStore` uses plain Zustand (no Immer).
- Store names always start with `use` prefix.
- No cross-store imports — stores must not read from each other. Components compose multiple stores.
- Undo history: `history[historyIndex]` is always the current state. Each snapshot holds rows, columns, fileFormat and assembly, restored together. Up to 20 steps.
- Never write `history` or call `useFileStore.setState()` from an operation: use one store action per operation (`applyChange({ rows, columns?, fileFormat?, assembly? })` for bulk replacements) so it is exactly one undo step.
- `useOperationStore.isCancelled` is a flag checked by `operation-runner.ts` between batches.

## Additional Zustand Stores

- `useContextMenuStore` lives in `GenomicContextMenu.tsx` (co-located with its only consumer). Manages context menu visibility and position.

## Data Flow

```
File Drop → useFileStore.loadFile() → parsers (BED/VCF/GFF3) → rows stored
Cell Edit → useFileStore.updateCell() → mutate row → record snapshot
API Operation → useOperationStore.startOperation() → runner → useFileStore.updateRows()
Client Operation → useFileStore.applyChange() (sort, merge, etc.)
Selection → useSelectionStore.toggleRow() / selectRange() / setSelectedRows()

Batch Mode → useBatchStore.enterBatchMode() → addFiles → addPipelineStep (×N) → startProcessing
  → parseFileFromDisk per file → applyOperation per pipeline step (chain) → exportFileContent → results[]
  → exportZip → downloadBatchZip (JSZip)
```
