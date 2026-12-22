import { beforeEach, describe, expect, it } from "vitest";

import { parseContent } from "../../parsers/parse-file";
import { useFileStore } from "../../stores/useFileStore";
import { removeDuplicateRows, runRemoveDuplicates } from "../remove-duplicates";

const VCF = [
  "##fileformat=VCFv4.2",
  "#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO",
  "chr1\t100\t.\tA\tG\t50\tPASS\t.",
  "chr1\t100\t.\tA\tT\t50\tPASS\t.",
  "chr1\t100\t.\tAC\tT\t50\tPASS\t.",
  "chr1\t100\trs1\tA\tG\t10\tPASS\t.",
].join("\n");

const GFF3 = [
  "##gff-version 3",
  "chr1\t.\tgene\t100\t200\t.\t+\t.\tID=g1",
  "chr1\t.\tmRNA\t100\t200\t.\t+\t.\tID=t1;Parent=g1",
  "chr1\t.\tmRNA\t100\t200\t.\t+\t.\tID=t2;Parent=g1",
  "chr1\t.\tmRNA\t100\t200\t.\t-\t.\tID=t2;Parent=g1",
  "chr1\t.\tgene\t100\t200\t.\t+\t.\tID=g1",
].join("\n");

describe("removeDuplicateRows", () => {
  it("keeps VCF variants at one position that differ in REF or ALT", () => {
    const rows = removeDuplicateRows(parseContent(VCF, "a.vcf").rows, "vcf");
    expect(rows.map((r) => `${r.REF}>${r.ALT}`)).toEqual(["A>G", "A>T", "AC>T"]);
  });

  it("keeps GFF3 features at one location that differ in type, strand or attributes", () => {
    const rows = removeDuplicateRows(parseContent(GFF3, "a.gff3").rows, "gff3");
    expect(rows.map((r) => `${r.type}${r.strand}${r.attributes}`)).toEqual([
      "gene+ID=g1",
      "mRNA+ID=t1;Parent=g1",
      "mRNA+ID=t2;Parent=g1",
      "mRNA-ID=t2;Parent=g1",
    ]);
  });

  it("still deduplicates BED by coordinates only", () => {
    const rows = parseContent("chr1\t1\t5\ta\nchr1\t1\t5\tb\n", "a.bed").rows;
    expect(removeDuplicateRows(rows, "bed4").map((r) => r.name)).toEqual(["a"]);
  });
});

describe("runRemoveDuplicates", () => {
  beforeEach(() => {
    const parsed = parseContent(VCF, "a.vcf");
    useFileStore.setState({ rows: parsed.rows, columns: parsed.columns, fileFormat: "vcf" });
  });

  it("applies the same variant-aware rule in the editor", () => {
    runRemoveDuplicates("vcf");
    expect(useFileStore.getState().rows.map((r) => `${r.REF}>${r.ALT}`)).toEqual(["A>G", "A>T", "AC>T"]);
  });
});
