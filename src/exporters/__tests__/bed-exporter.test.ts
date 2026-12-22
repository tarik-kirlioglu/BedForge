import { describe, expect, it } from "vitest";

import { parseContent } from "../../parsers/parse-file";
import { exportBed } from "../bed-exporter";
import type { BedFormat } from "../../types/bed";

const BED12 = "chr1\t1\t9\ta\t5\t+\t1\t9\t0,0,0\t1\t8\t0";

/** Parse a BED file, add a GC column as the GC Content operation does, and export it */
function exportWithGC(content: string): string {
  const parsed = parseContent(content, "a.bed");
  const rows = parsed.rows.map((row) => ({ ...row, gc_content: "53.6%" }));
  return exportBed(rows, parsed.fileFormat as BedFormat, [...parsed.columns, "gc_content"]);
}

describe("exportBed", () => {
  it.each([
    ["BED3", "chr1\t1\t9"],
    ["BED4", "chr1\t1\t9\ta"],
    ["BED6", "chr1\t1\t9\ta\t5\t+"],
    ["BED12", BED12],
  ])("round-trips %s unchanged when there are no added columns", (_name, content) => {
    const parsed = parseContent(content, "a.bed");
    expect(exportBed(parsed.rows, parsed.fileFormat as BedFormat, parsed.columns)).toBe(content);
  });

  it.each([
    ["BED3", "chr1\t1\t9", "chr1\t1\t9\t.\t0\t.\t53.6%"],
    ["BED4", "chr1\t1\t9\ta", "chr1\t1\t9\ta\t0\t.\t53.6%"],
    ["BED6", "chr1\t1\t9\ta\t5\t-", "chr1\t1\t9\ta\t5\t-\t53.6%"],
  ])("writes GC content after the six standard fields for %s", (_name, content, expected) => {
    expect(exportWithGC(content)).toBe(
      `#chrom\tchromStart\tchromEnd\tname\tscore\tstrand\tgc_content\n${expected}`,
    );
  });

  it("writes GC content after all twelve fields for BED12", () => {
    expect(exportWithGC(BED12).split("\n")[1]).toBe(`${BED12}\t53.6%`);
  });

  it("writes a dot for rows without a GC value", () => {
    const parsed = parseContent("chr1\t1\t9", "a.bed");
    const exported = exportBed(parsed.rows, "bed3", [...parsed.columns, "gc_content"]);
    expect(exported.split("\n")[1]).toBe("chr1\t1\t9\t.\t0\t.\t.");
  });

  it("produces a file that opens again with its coordinates and fields intact", () => {
    const reopened = parseContent(exportWithGC("chr1\t1\t9\ta\t5\t-"), "b.bed");
    expect(reopened.fileFormat).toBe("bed6");
    expect(reopened.rows).toHaveLength(1);
    expect(reopened.rows[0]).toMatchObject({ chrom: "chr1", chromStart: 1, chromEnd: 9, name: "a", score: 5, strand: "-" });
  });
});
