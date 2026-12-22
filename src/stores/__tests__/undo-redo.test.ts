import { beforeEach, describe, expect, it, vi } from "vitest";

import { exportBed } from "../../exporters/bed-exporter";
import { runAnnotateGenes } from "../../operations/annotate-genes";
import { runComplement } from "../../operations/complement";
import { runExtractAttributes } from "../../operations/gff3-attribute-parser";
import { runExtractInfoFields } from "../../operations/info-parser";
import { runMergeRegions } from "../../operations/merge-regions";
import { runSort } from "../../operations/sort-rows";
import { applyFixes } from "../../operations/validate-coordinates";
import { parseContent } from "../../parsers/parse-file";
import { SPECIES_LIST } from "../../types/genomic";
import { useFileStore } from "../useFileStore";
import type { BedFormat } from "../../types/bed";

const BED6 = "chr2\t5\t9\tb\t2\t-\nchr1\t1\t10\ta\t1\t+\nchr1\t5\t20\tc\t3\t+";

function load(content: string, fileName = "a.bed"): void {
  useFileStore.getState().loadFile(parseContent(content, fileName));
  useFileStore.getState().setSpeciesAndAssembly(SPECIES_LIST[0]!, "GRCh38");
}

/** Everything the user sees or exports */
function visibleState(): unknown {
  const { rows, columns, fileFormat, assembly } = useFileStore.getState();
  return structuredClone({ rows, columns, fileFormat, assembly });
}

const undo = (): void => useFileStore.getState().undo();
const redo = (): void => useFileStore.getState().redo();
const setName = (value: string): void => useFileStore.getState().updateCell(0, "name", value);
const firstName = (): unknown => useFileStore.getState().rows[0]!.name;

describe("undo / redo", () => {
  beforeEach(() => load(BED6));

  it("steps back through edits one at a time", () => {
    setName("x");
    setName("y");
    undo();
    expect(firstName()).toBe("x");
    undo();
    expect(firstName()).toBe("b");
  });

  it("redoes up to and including the latest edit", () => {
    setName("x");
    setName("y");
    undo();
    undo();
    redo();
    expect(firstName()).toBe("x");
    redo();
    expect(firstName()).toBe("y");
  });

  it("does nothing past either end of the history", () => {
    setName("x");
    redo();
    expect(firstName()).toBe("x");
    undo();
    undo();
    undo();
    expect(firstName()).toBe("b");
  });

  it("drops redo steps after a new edit", () => {
    setName("x");
    undo();
    setName("z");
    redo();
    expect(firstName()).toBe("z");
    undo();
    expect(firstName()).toBe("b");
  });

  it("keeps the 20 most recent steps", () => {
    for (let i = 1; i <= 25; i++) setName(`n${i}`);
    for (let i = 0; i < 30; i++) undo();
    expect(firstName()).toBe("n5");
  });

  it("does not use up a step when nothing changed", () => {
    setName("x");
    setName("x");
    undo();
    expect(firstName()).toBe("b");
  });

  it("exports all original columns after undoing a merge", () => {
    runMergeRegions();
    undo();
    const { rows, fileFormat, columns } = useFileStore.getState();
    expect(exportBed(rows, fileFormat as BedFormat, columns)).toBe(BED6);
  });
});

describe("each operation is a single undo step", () => {
  const GFF3 = "##gff-version 3\nchr1\t.\tgene\t1\t9\t.\t+\t.\tID=g1;Name=n1;biotype=x";
  const VCF = "##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\nchr1\t1\t.\tA\tG\t5\tPASS\tDP=1;AF=2";

  const cases: Array<[string, string, string, () => void | Promise<void>]> = [
    ["edit cell", BED6, "a.bed", () => setName("x")],
    ["delete rows", BED6, "a.bed", () => useFileStore.getState().deleteRows(new Set([0]))],
    ["add row", BED6, "a.bed", () => useFileStore.getState().addRow(0)],
    ["add column", BED6, "a.bed", () => useFileStore.getState().addColumn("gc_content", new Map([[0, "50%"]]))],
    ["sort", BED6, "a.bed", () => runSort("bed6")],
    ["merge", BED6, "a.bed", () => runMergeRegions()],
    ["complement", BED6, "a.bed", () => runComplement(new Map([["chr1", 100], ["chr2", 100]]))],
    ["validate and fix", "chr1\t9\t1\nchr1\t2\t5\nchr1\t2\t5", "a.bed", () => applyFixes(new Set(["swapped", "duplicate"]))],
    ["parse INFO", VCF, "a.vcf", () => runExtractInfoFields(["DP", "AF"])],
    ["parse attributes", GFF3, "a.gff3", () => runExtractAttributes(["ID", "Name", "biotype"])],
    ["annotate BED3", "chr1\t1\t9", "a.bed", async () => {
      vi.stubGlobal("fetch", () => Promise.resolve(Response.json([{ external_name: "G", biotype: "protein_coding" }])));
      await runAnnotateGenes(useFileStore.getState().rows, "GRCh38", "bed3");
      vi.unstubAllGlobals();
    }],
  ];

  it.each(cases)("%s", async (_name, content, fileName, run) => {
    load(content, fileName);
    const before = visibleState();
    await run();
    const after = visibleState();
    expect(after).not.toEqual(before);

    undo();
    expect(visibleState()).toEqual(before);
    redo();
    expect(visibleState()).toEqual(after);
  });
});
