import { afterEach, describe, expect, it, vi } from "vitest";

import { exportFileContent } from "../../exporters/batch-export";
import { parseContent } from "../../parsers/parse-file";
import { liftOverRow } from "../liftover-rows";

/** [original start, original end, mapped start, mapped end, strand, chromosome] in 1-based coordinates */
type Segment = [number, number, number, number, (1 | -1)?, string?];

/** Lift one line with the given Ensembl mapping; returns the exported line or null if removed */
async function lift(line: string, segments: Segment[], fileName = "a.bed"): Promise<string | null> {
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json({
    mappings: segments.map(([start, end, mappedStart, mappedEnd, strand = 1, chrom = "1"]) => ({
      original: { start, end },
      mapped: { seq_region_name: chrom, start: mappedStart, end: mappedEnd, strand },
    })),
  })));
  const parsed = parseContent(line, fileName);
  const row = await liftOverRow(parsed.rows[0]!, {
    sourceAssembly: "GRCh37", targetAssembly: "GRCh38", format: parsed.fileFormat, useChrPrefix: true, speciesName: "human",
  });
  return row && exportFileContent(parsed, [row], parsed.columns).split("\n").at(-1)!;
}

const vcf = (pos: number, ref: string, alt: string): string =>
  `#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\nchr1\t${pos}\t.\t${ref}\t${alt}\t5\tPASS\t.`;

afterEach(() => { vi.unstubAllGlobals(); });

describe("regions mapped in several pieces", () => {
  it("spans all pieces when only a few bases are missing between them", async () => {
    // Real case: GRCh37 2:89000000-89100000
    expect(await lift("chr2\t88999999\t89100000", [
      [89000000, 89032282, 88700482, 88732764, 1, "2"],
      [89032283, 89100000, 88732766, 88800483, 1, "2"],
    ])).toBe("chr2\t88700481\t88800483");
  });

  it("removes a region whose pieces end up far apart", async () => {
    expect(await lift("chr1\t0\t200", [[1, 100, 1001, 1100], [101, 200, 9001, 9100]])).toBeNull();
  });

  it("removes a region that is mostly missing in the target", async () => {
    expect(await lift("chr1\t0\t200", [[1, 20, 1001, 1020]])).toBeNull();
  });

  it("ignores a tiny piece on another chromosome", async () => {
    expect(await lift("chr1\t0\t200", [[1, 196, 1001, 1196], [197, 200, 1, 4, 1, "5"]])).toBe("chr1\t1000\t1196");
  });

  it("removes a zero-length region", async () => {
    expect(await lift("chr1\t100\t100", [[10001, 100, 10001, 100]])).toBeNull();
  });
});

describe("regions on the opposite strand in the target", () => {
  it.each([["+", "-"], ["-", "+"], [".", "."]])("turns BED strand %s into %s", async (before, after) => {
    expect(await lift(`chr1\t0\t100\ta\t5\t${before}`, [[1, 100, 501, 600, -1]])).toBe(`chr1\t500\t600\ta\t5\t${after}`);
  });

  it("flips GFF3 strand", async () => {
    expect(await lift("chr1\t.\tgene\t1\t100\t.\t+\t.\tID=g", [[1, 100, 501, 600, -1]], "a.gff3"))
      .toBe("chr1\t.\tgene\t501\t600\t.\t-\t.\tID=g");
  });

  it("reverse-complements VCF substitutions", async () => {
    expect(await lift(vcf(100, "AC", "GT,CC"), [[100, 101, 501, 502, -1]], "a.vcf")).toBe("chr1\t501\t.\tGT\tAC,GG\t5\tPASS\t.");
  });

  it("removes VCF indels, which would need the reference sequence", async () => {
    expect(await lift(vcf(100, "AC", "A"), [[100, 101, 501, 502, -1]], "a.vcf")).toBeNull();
  });
});

it("removes a VCF variant whose REF no longer maps in one piece", async () => {
  expect(await lift(vcf(100, "AC", "A"), [[100, 100, 501, 501], [101, 101, 503, 503]], "a.vcf")).toBeNull();
});

describe("BED12", () => {
  const line = (start: number, end: number, strand: string, thick: [number, number], sizes: string, starts: string): string =>
    `chr1\t${start}\t${end}\ttx\t0\t${strand}\t${thick[0]}\t${thick[1]}\t0\t${sizes.split(",").filter(Boolean).length}\t${sizes}\t${starts}`;
  const transcript = line(1000, 1100, "+", [1010, 1090], "20,30,", "0,70,");

  it("moves thick coordinates and keeps blocks when the region only shifts", async () => {
    expect(await lift(transcript, [[1001, 1100, 5001, 5100]])).toBe(line(5000, 5100, "+", [5010, 5090], "20,30,", "0,70,"));
  });

  it("mirrors thick coordinates and blocks on the opposite strand", async () => {
    expect(await lift(line(1000, 1100, "+", [1010, 1080], "20,30,", "0,70,"), [[1001, 1100, 5001, 5100, -1]]))
      .toBe(line(5000, 5100, "-", [5020, 5090], "30,20,", "0,80,"));
  });

  it("moves later blocks when bases were inserted in an intron", async () => {
    expect(await lift(transcript, [[1001, 1050, 5001, 5050], [1051, 1100, 5053, 5102]]))
      .toBe(line(5000, 5102, "+", [5010, 5092], "20,30,", "0,72,"));
  });

  it("keeps an empty thick region empty for non-coding transcripts", async () => {
    expect(await lift(line(1000, 1100, "+", [1000, 1000], "100", "0"), [[1001, 1100, 5001, 5100]]))
      .toBe(line(5000, 5100, "+", [5000, 5000], "100", "0"));
  });

  it("removes a transcript with a block edge that does not map", async () => {
    expect(await lift(line(1000, 1100, "+", [1010, 1090], "20,30", "0,70"), [[1001, 1019, 5001, 5019], [1022, 1100, 5020, 5098]])).toBeNull();
  });
});
