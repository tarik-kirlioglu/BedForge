import { afterEach, expect, it, vi } from "vitest";

import { SPECIES_LIST } from "../../types/genomic";
import { useBatchStore } from "../useBatchStore";

afterEach(() => { vi.unstubAllGlobals(); });

it("includes GC content in batch output files, also after later steps", async () => {
  vi.stubGlobal("fetch", (url: string) => Promise.resolve(
    Response.json(url.includes("/sequence/") ? { seq: "GGAA" } : [{ external_name: "G1", biotype: "protein_coding" }]),
  ));
  useBatchStore.setState({
    files: [{ id: "f", file: new File(["chr1\t1\t5"], "a.bed"), fileName: "a.bed", status: "pending" }],
    species: SPECIES_LIST[0]!,
    assembly: "GRCh38",
    pipeline: [
      { id: "1", operationId: "gc-content", params: {} },
      { id: "2", operationId: "annotate", params: {} },
    ],
  });
  await useBatchStore.getState().startProcessing();
  expect(useBatchStore.getState().results[0]!.content.split("\n")[1]).toBe("chr1\t1\t5\tG1\t0\t.\t50.0%");
});
