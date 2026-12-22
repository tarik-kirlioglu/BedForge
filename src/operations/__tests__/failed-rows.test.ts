import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseContent } from "../../parsers/parse-file";
import { useBatchStore } from "../../stores/useBatchStore";
import { useFileStore } from "../../stores/useFileStore";
import { useSelectionStore } from "../../stores/useSelectionStore";
import { SPECIES_LIST } from "../../types/genomic";
import { runAnnotateGenes } from "../annotate-genes";
import { runCleanIntergenic } from "../clean-intergenic";
import { runGCContent } from "../gc-content";
import type { BatchOperationId } from "../../types/batch";

/** chr1 has a gene, chr2 has none, and every request for chr8 is rejected */
function fakeEnsembl(url: string): Response {
  if (/\/8:/.test(url)) return new Response("bad request", { status: 400 });
  if (url.includes("/sequence/")) return Response.json({ seq: "GGAA" });
  return Response.json(/\/1:/.test(url) ? [{ external_name: "GENE1", biotype: "protein_coding" }] : []);
}

const MIXED = "chr1\t10\t20\nchr2\t10\t20\nchr8\t10\t20\nchr8\t30\t40";
const ALL_FAIL = "chr8\t10\t20\nchr8\t30\t40";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(fakeEnsembl(url))));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(toast, "success");
  vi.spyOn(toast, "warning");
  vi.spyOn(toast, "error");
  useSelectionStore.getState().clearSelection();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type EditorOperation = () => Promise<void>;
const rows = () => useFileStore.getState().rows;
const editorCases: Array<[string, EditorOperation, string]> = [
  ["Annotate Genes", () => runAnnotateGenes(rows(), "GRCh38", "bed3"), "1 annotated, 1 intergenic. 2 rows not annotated"],
  ["GC Content", () => runGCContent(rows(), "GRCh38", true, "bed3"), "2 regions processed. 2 rows without GC content"],
  ["Clean Intergenic", () => runCleanIntergenic(rows(), "GRCh38", true, "bed3"), "Kept 1 genic region, removed 1 intergenic. 2 rows kept unchecked"],
];

describe.each(editorCases)("%s in the editor", (_name, run, expectedText) => {
  function load(content: string): void {
    useFileStore.getState().loadFile(parseContent(content, "a.bed"));
  }

  it("warns how many rows failed and selects them", async () => {
    load(MIXED);
    await run();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ description: expect.stringContaining(expectedText) as string }),
    );
    expect([...useSelectionStore.getState().selectedRowIndices]).toEqual([2, 3]);
  });

  it("reports an error and changes nothing when every row fails", async () => {
    load(ALL_FAIL);
    const before = useFileStore.getState();
    await run();
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(useFileStore.getState().rows).toBe(before.rows);
    expect(useFileStore.getState().columns).toBe(before.columns);
  });

  it("reports plain success and keeps the selection when nothing fails", async () => {
    load("chr1\t10\t20\nchr1\t30\t40");
    useSelectionStore.getState().setSelectedRows(new Set([1]));
    await run();
    expect(toast.success).toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    expect([...useSelectionStore.getState().selectedRowIndices]).toEqual([1]);
  });
});

const batchCases: Array<[BatchOperationId, string]> = [
  ["annotate", "2 rows not annotated (Ensembl request failed)"],
  ["gc-content", "2 rows without GC content (Ensembl request failed)"],
  ["clean-intergenic", "2 rows kept unchecked (Ensembl request failed)"],
];

describe.each(batchCases)("%s in batch mode", (operationId, expectedNotice) => {
  async function runBatch(content: string) {
    useBatchStore.getState().reset();
    useBatchStore.setState({
      files: [{ id: "f", file: new File([content], "a.bed"), fileName: "a.bed", status: "pending" }],
      species: SPECIES_LIST[0]!,
      assembly: "GRCh38",
      pipeline: [{ id: "1", operationId, params: {} }],
    });
    await useBatchStore.getState().startProcessing();
    return useBatchStore.getState().files[0]!;
  }

  it("shows how many rows failed", async () => {
    const file = await runBatch(MIXED);
    expect(file.status).toBe("done");
    expect(file.notice).toBe(expectedNotice);
  });

  it("fails the file when every row fails", async () => {
    const file = await runBatch(ALL_FAIL);
    expect(file.status).toBe("error");
    expect(useBatchStore.getState().results).toEqual([]);
  });

  it("shows no notice when nothing fails", async () => {
    expect((await runBatch("chr1\t10\t20")).notice).toBeUndefined();
  });
});
