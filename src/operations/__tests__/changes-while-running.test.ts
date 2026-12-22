import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseContent } from "../../parsers/parse-file";
import { useFileStore } from "../../stores/useFileStore";
import { useSelectionStore } from "../../stores/useSelectionStore";
import { runAnnotateGenes } from "../annotate-genes";
import { runCleanIntergenic } from "../clean-intergenic";
import { runGCContent } from "../gc-content";
import { runMergeRegions } from "../merge-regions";
import { runSort } from "../sort-rows";

/** Out of order on purpose: chr2 is genic with 100% GC, chr1 is intergenic with 0% GC */
const FILE = "chr2\t10\t20\tb\nchr1\t10\t20\ta";

/** Run `action` once, while the first Ensembl request is still in progress */
function interruptWith(action: () => void): void {
  let pending = true;
  vi.stubGlobal("fetch", async (url: string) => {
    if (pending) { pending = false; action(); }
    const isChr2 = /\/2:/.test(url);
    if (url.includes("/sequence/")) return Response.json({ seq: isChr2 ? "GGGG" : "AAAA" });
    return Response.json(isChr2 ? [{ external_name: "GENE2", biotype: "protein_coding" }] : []);
  });
}
const rows = () => useFileStore.getState().rows;
const values = (column: string): string[] => rows().map((r) => `${r.chrom}=${r[column]}`);

beforeEach(() => {
  useFileStore.getState().loadFile(parseContent(FILE, "a.bed"));
  useSelectionStore.getState().clearSelection();
  vi.spyOn(toast, "warning");
  vi.spyOn(toast, "error");
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("sorting while an operation is running", () => {
  beforeEach(() => interruptWith(() => runSort("bed4")));

  it("annotates the right rows", async () => {
    await runAnnotateGenes(rows(), "GRCh38", "bed4");
    expect(values("name")).toEqual(["chr1=.", "chr2=GENE2"]);
  });
  it("writes GC content to the right rows", async () => {
    await runGCContent(rows(), "GRCh38", true, "bed4");
    expect(values("gc_content")).toEqual(["chr1=0.0%", "chr2=100.0%"]);
  });
  it("removes the right intergenic row", async () => {
    await runCleanIntergenic(rows(), "GRCh38", true, "bed4");
    expect(values("name")).toEqual(["chr2=b"]);
  });
});

it("does not annotate a row whose coordinates were edited meanwhile", async () => {
  interruptWith(() => useFileStore.getState().updateCell(0, "chromStart", 5));
  await runAnnotateGenes(rows(), "GRCh38", "bed4");
  expect(values("name")).toEqual(["chr2=b", "chr1=."]);
  expect(toast.warning).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    description: expect.stringContaining("1 row not annotated (edited while running)") as string,
  }));
});

it("changes nothing when the rows were replaced meanwhile", async () => {
  interruptWith(() => runMergeRegions());
  await runCleanIntergenic(rows(), "GRCh38", true, "bed4");
  expect(rows()).toHaveLength(2);
  expect(toast.error).toHaveBeenCalled();
});

describe("selection", () => {
  it("still refers to the same row after sorting", () => {
    useSelectionStore.getState().setSelectedRows(new Set([rows()[0]!._index]));
    runSort("bed4");
    useFileStore.getState().deleteRows(useSelectionStore.getState().selectedRowIndices);
    expect(rows().map((r) => r.name)).toEqual(["a"]);
  });

  it("is cleared when a merge replaces all rows", () => {
    useSelectionStore.getState().setSelectedRows(new Set([0]));
    runMergeRegions();
    expect(useSelectionStore.getState().selectedRowIndices.size).toBe(0);
  });
});
