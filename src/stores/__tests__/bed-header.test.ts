import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { exportFileContent, getBatchExportFileName } from "../../exporters/batch-export";
import { exportCurrentBed } from "../../exporters/current-file";
import { runGCContent } from "../../operations/gc-content";
import { runLiftOver } from "../../operations/liftover-operation";
import { runMergeRegions } from "../../operations/merge-regions";
import { parseContent, parseFileFromDisk } from "../../parsers/parse-file";
import { SPECIES_LIST } from "../../types/genomic";
import { useBatchStore } from "../useBatchStore";
import { useFileStore } from "../useFileStore";
import type { BatchOperationId } from "../../types/batch";

const ROW = "chr1\t10\t20\tp\t5\t.\t1.0\t2.0\t3.0\t4";
const HEADER = [
  "# made by MACS",
  "browser position chr1:1-100",
  'track type=narrowPeak name="My peaks" db=hg19 color=255,0,0',
  "#chrom\tstart\tend\tname\tscore\tstrand\tsignal\tp\tq\tpeak",
];
const FILE = [...HEADER, ROW].join("\n");

function open(content: string): void {
  useFileStore.getState().loadFile(parseContent(content, "a.bed"));
  useFileStore.getState().setSpeciesAndAssembly(SPECIES_LIST[0]!, "GRCh37");
}
const headerOf = (content: string): string[] => content.split("\n").filter((l) => /^(#|track|browser)/.test(l));
const exported = (): string => exportCurrentBed(useFileStore.getState().rows);

beforeEach(() => {
  vi.stubGlobal("fetch", (url: string) => Promise.resolve(Response.json(
    url.includes("/map/") ? { mappings: [{ original: { start: 11, end: 20 }, mapped: { seq_region_name: "1", start: 1011, end: 1020, strand: 1 } }] } : { seq: "GGAA" },
  )));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("BED header lines in the editor", () => {
  it("exports an untouched file exactly as it was", () => {
    open(FILE);
    expect(exported()).toBe(FILE);
  });

  it("drops the genome and position after LiftOver, and restores them on undo", async () => {
    open(FILE);
    await runLiftOver("GRCh37", "GRCh38", true, "bed6");
    expect(headerOf(exported())).toEqual([
      "# made by MACS",
      'track type=narrowPeak name="My peaks" color=255,0,0',
      HEADER[3],
    ]);
    useFileStore.getState().undo();
    expect(exported()).toBe(FILE);
  });

  it("drops the track type and column names after a merge changes the columns", () => {
    open(FILE);
    runMergeRegions();
    expect(exported()).toBe([
      "# made by MACS",
      "browser position chr1:1-100",
      'track name="My peaks" db=hg19 color=255,0,0',
      "chr1\t10\t20",
    ].join("\n"));
  });

  it("writes one column header after the track line when GC content is added", async () => {
    open(FILE);
    await runGCContent(useFileStore.getState().rows, "GRCh37", true, "bed6");
    const header = headerOf(exported());
    expect(header.filter((l) => l.startsWith("#chrom"))).toHaveLength(1);
    expect(header.at(-1)).toMatch(/^#chrom\tchromStart.*\tgc_content$/);
  });

  it("does not carry a header over to the next file", () => {
    open(FILE);
    open("chr1\t1\t9");
    expect(exported()).toBe("chr1\t1\t9");
  });
});

describe("BED header lines in batch mode", () => {
  async function runBatch(operationId: BatchOperationId, params = {}): Promise<string> {
    useBatchStore.getState().reset();
    useBatchStore.setState({
      files: [{ id: "f", file: new File([FILE], "a.bed"), fileName: "a.bed", status: "pending" }],
      species: SPECIES_LIST[0]!,
      assembly: "GRCh37",
      pipeline: [{ id: "1", operationId, params }],
    });
    await useBatchStore.getState().startProcessing();
    return useBatchStore.getState().results[0]!.content;
  }

  it("keeps the header when the data layout is unchanged", async () => {
    expect(await runBatch("sort")).toBe(FILE);
  });

  it("drops the genome after LiftOver", async () => {
    const content = await runBatch("liftover", { targetAssembly: "GRCh38" });
    expect(content).toContain("track type=narrowPeak");
    expect(content).not.toMatch(/hg19|browser position/);
  });
});

describe("peak files", () => {
  it.each(["a.narrowPeak", "a.broadPeak", "a.NARROWPEAK"])("opens %s", async (name) => {
    const parsed = await parseFileFromDisk(new File([FILE], name));
    expect(parsed.fileFormat).toBe("bed6");
    expect(exportFileContent(parsed, parsed.rows, parsed.columns)).toBe(FILE);
  });

  it.each(["a.narrowPeak", "a.broadPeak.gz", "a.bed"])("names batch output of %s as BED", (name) => {
    expect(getBatchExportFileName(name, "_sorted")).toBe("a_sorted.bed");
  });
});
