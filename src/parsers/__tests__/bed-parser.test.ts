import { describe, expect, it } from "vitest";

import { exportBed } from "../../exporters/bed-exporter";
import { parseContent } from "../parse-file";
import type { BedFormat } from "../../types/bed";

const NARROW_PEAK = "chr1\t100\t500\tpeak_1\t250\t.\t5.12\t8.40\t6.01\t150";
const BED12 = "chr1\t1\t9\ta\t5\t+\t1\t9\t0,0,0\t1\t8\t0";

function roundTrip(content: string, addedColumns: string[] = []): string {
  const parsed = parseContent(content, "a.bed");
  return exportBed(parsed.rows, parsed.fileFormat as BedFormat, [...parsed.columns, ...addedColumns]);
}

describe("BED round trip", () => {
  it.each([
    ["BED5", "chr1\t1\t9\ta\t700"],
    ["BED4 with a text column", "chr1\t1\t9\ta\tpromoter"],
    ["BED6 with one extra column", "chr1\t1\t9\ta\t5\t+\tfoo"],
    ["narrowPeak", NARROW_PEAK],
    ["BED12 with extra columns", `${BED12}\tfoo\t0.50`],
    ["an empty extra column", "chr1\t1\t9\ta\t5\t+\t\tfoo"],
    ["a decimal score", "chr1\t1\t9\ta\t5.75\t+"],
    ["a score with trailing zeros", "chr1\t1\t9\ta\t5.10\t+"],
    ["a missing score", "chr1\t1\t9\ta\t.\t+"],
    ["missing thick coordinates", "chr1\t1\t9\ta\t5\t+\t.\t.\t0\t1\t8\t0"],
  ])("keeps %s exactly as it was", (_name, content) => {
    expect(roundTrip(content)).toBe(content);
  });

  it("writes added columns after the file's own extra columns", () => {
    const [header, row] = roundTrip(NARROW_PEAK, ["gc_content"]).split("\n");
    expect(header).toBe("#chrom\tchromStart\tchromEnd\tname\tscore\tstrand\tfield7\tfield8\tfield9\tfield10\tgc_content");
    expect(row).toBe(`${NARROW_PEAK}\t.`);
  });

  it("keeps the BED5 score when a column is added", () => {
    expect(roundTrip("chr1\t1\t9\ta\t700", ["gc_content"]).split("\n")[1]).toBe("chr1\t1\t9\ta\t700\t.\t.");
  });
});

describe("parseBed columns", () => {
  it("shows extra columns by their position in the file", () => {
    const { columns, rows, fileFormat } = parseContent(NARROW_PEAK, "a.bed");
    expect(fileFormat).toBe("bed6");
    expect(columns.slice(6)).toEqual(["field7", "field8", "field9", "field10"]);
    expect(rows[0]).toMatchObject({ field7: "5.12", field10: "150" });
  });

  it("shows the score of a BED5 file", () => {
    const { columns, rows } = parseContent("chr1\t1\t9\ta\t700", "a.bed");
    expect(columns).toEqual(["chrom", "chromStart", "chromEnd", "name", "score"]);
    expect(rows[0]!.score).toBe(700);
  });

  it("does not leak one file's extra columns into the next", () => {
    parseContent(NARROW_PEAK, "a.bed");
    expect(parseContent("chr1\t1\t9\ta\t5\t+", "b.bed").columns).toHaveLength(6);
  });
});
