import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SPECIES_LIST } from "../../types/genomic";
import { useBatchStore } from "../useBatchStore";
import type { BatchOperationId } from "../../types/batch";

/** Fake Ensembl: /map shifts coordinates by +1000, except for regions that cannot be mapped */
function fakeEnsembl(url: string): Response {
  const match = /\/map\/human\/GRCh37\/([^:]+):(\d+)\.\.(\d+)\/GRCh38/.exec(url);
  if (!match) return new Response("unexpected request", { status: 500 });
  const [, chrom, start, end] = match;
  if (chrom === "Un_x") return Response.json({ error: "No slice found" }, { status: 400 });
  if (chrom === "9") return Response.json({ mappings: [] });
  if (chrom === "8") return new Response("unavailable", { status: 503 });
  return Response.json({
    mappings: [{
      original: { start: Number(start), end: Number(end) },
      mapped: { seq_region_name: chrom, start: Number(start) + 1000, end: Number(end) + 1000, strand: 1 },
    }],
  });
}

async function runPipeline(contents: string[], extraSteps: BatchOperationId[] = []): Promise<void> {
  useBatchStore.getState().reset();
  useBatchStore.setState({
    files: contents.map((content, i) => ({
      id: String(i),
      file: new File([content], `f${i}.bed`),
      fileName: `f${i}.bed`,
      status: "pending",
    })),
    species: SPECIES_LIST[0]!,
    assembly: "GRCh37",
    pipeline: [
      { id: "lift", operationId: "liftover", params: { targetAssembly: "GRCh38" } },
      ...extraSteps.map((operationId) => ({ id: operationId, operationId, params: {} })),
    ],
  });
  await useBatchStore.getState().startProcessing();
}

const outputs = (): string[] => useBatchStore.getState().results.map((r) => r.content);
const file = (i: number) => useBatchStore.getState().files[i]!;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(fakeEnsembl(url))));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("batch LiftOver", () => {
  it("leaves out rows with no equivalent instead of keeping old coordinates", async () => {
    await runPipeline(["chr1\t10\t20\nchr9\t10\t20\nchrUn_x\t10\t20"]);
    expect(outputs()).toEqual(["chr1\t1010\t1020"]);
  });

  it("tells the user how many rows were removed", async () => {
    await runPipeline(["chr1\t10\t20\nchr9\t10\t20\nchrUn_x\t10\t20"], ["sort"]);
    expect(file(0).status).toBe("done");
    expect(file(0).notice).toBe("2 rows removed (no clear equivalent in GRCh38)");
  });

  it("shows no notice when every row was converted", async () => {
    await runPipeline(["chr1\t10\t20"]);
    expect(file(0).notice).toBeUndefined();
  });

  it("fails only the file whose request failed and exports nothing for it", async () => {
    await runPipeline(["chr1\t10\t20\nchr8\t10\t20", "chr1\t30\t40"]);
    expect(file(0).status).toBe("error");
    expect(file(0).error).toContain("1 request failed");
    expect(outputs()).toEqual(["chr1\t1030\t1040"]);
  });

  it("keeps each file's own chromosome naming", async () => {
    await runPipeline(["chr1\t10\t20", "1\t10\t20"]);
    expect(outputs()).toEqual(["chr1\t1010\t1020", "1\t1010\t1020"]);
  });

  it("fails a file in which no row can be converted", async () => {
    await runPipeline(["chr9\t10\t20"]);
    expect(file(0).status).toBe("error");
    expect(outputs()).toEqual([]);
  });

  it("exports nothing for a file cancelled partway", async () => {
    const running = runPipeline([Array.from({ length: 10 }, (_, i) => `chr1\t${i}\t${i + 5}`).join("\n")]);
    useBatchStore.getState().cancelProcessing();
    await running;
    expect(outputs()).toEqual([]);
  });
});
