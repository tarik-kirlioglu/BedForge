import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseContent } from "../../parsers/parse-file";
import { useFileStore } from "../../stores/useFileStore";
import { useOperationStore } from "../../stores/useOperationStore";
import { SPECIES_LIST } from "../../types/genomic";
import { runLiftOver } from "../liftover-operation";

/** Fake /map endpoint: shifts coordinates by +1000, with regions that cannot be mapped */
function fakeMap(url: string): Response {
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

function load(content: string, fileName = "a.bed"): void {
  useFileStore.getState().loadFile(parseContent(content, fileName));
  useFileStore.getState().setSpeciesAndAssembly(SPECIES_LIST[0]!, "GRCh37");
}

function lift(): Promise<void> {
  const { fileFormat } = useFileStore.getState();
  return runLiftOver("GRCh37", "GRCh38", true, fileFormat!);
}

function regions(): string[] {
  return useFileStore.getState().rows.map((r) => `${r.chrom}:${r.chromStart}-${r.chromEnd}`);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(fakeMap(url))));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runLiftOver", () => {
  it("converts every row and switches the file to the target assembly", async () => {
    load("chr1\t10\t20\nchr2\t30\t40");
    await lift();
    expect(regions()).toEqual(["chr1:1010-1020", "chr2:1030-1040"]);
    expect(useFileStore.getState().assembly).toBe("GRCh38");
  });

  it("moves only POS for VCF rows", async () => {
    load("##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\nchr1\t100\t.\tAC\tG\t50\tPASS\t.", "a.vcf");
    await lift();
    expect(useFileStore.getState().rows[0]).toMatchObject({ CHROM: "chr1", POS: 1100, REF: "AC" });
  });

  it("moves start and end for GFF3 rows", async () => {
    load("##gff-version 3\nchr1\t.\tgene\t100\t200\t.\t+\t.\tID=g1", "a.gff3");
    await lift();
    expect(useFileStore.getState().rows[0]).toMatchObject({ seqid: "chr1", start: 1100, end: 1200 });
  });

  it("removes rows with no equivalent in the target assembly", async () => {
    load("chr1\t10\t20\nchr9\t10\t20\nchrUn_x\t10\t20");
    await lift();
    expect(regions()).toEqual(["chr1:1010-1020"]);
  });

  it("restores removed rows, coordinates and assembly with one undo", async () => {
    load("chr1\t10\t20\nchr9\t10\t20");
    await lift();
    useFileStore.getState().undo();
    expect(regions()).toEqual(["chr1:10-20", "chr9:10-20"]);
    expect(useFileStore.getState().assembly).toBe("GRCh37");
  });

  it("changes nothing when a request fails", async () => {
    load("chr1\t10\t20\nchr8\t10\t20");
    await lift();
    expect(regions()).toEqual(["chr1:10-20", "chr8:10-20"]);
    expect(useFileStore.getState().assembly).toBe("GRCh37");
  });

  it("changes nothing when no row can be mapped", async () => {
    load("chr9\t10\t20");
    await lift();
    expect(regions()).toEqual(["chr9:10-20"]);
    expect(useFileStore.getState().assembly).toBe("GRCh37");
  });

  it("changes nothing when cancelled partway", async () => {
    load(Array.from({ length: 10 }, (_, i) => `chr1\t${i}\t${i + 5}`).join("\n"));
    const before = regions();
    const running = lift();
    useOperationStore.getState().cancelOperation();
    await running;
    expect(regions()).toEqual(before);
    expect(useFileStore.getState().assembly).toBe("GRCh37");
  });

  it("does not overwrite edits made while it was running", async () => {
    load("chr1\t10\t20");
    const running = lift();
    useFileStore.getState().updateCell(0, "chromStart", 15);
    await running;
    expect(regions()).toEqual(["chr1:15-20"]);
    expect(useFileStore.getState().assembly).toBe("GRCh37");
  });
});
