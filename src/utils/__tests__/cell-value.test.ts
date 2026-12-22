import { describe, expect, it } from "vitest";

import { findAndReplace } from "../../operations/find-replace";
import { parseCellValue } from "../cell-value";

describe("parseCellValue", () => {
  it.each([
    ["score", "5.9", 5.9],
    ["score", "700", 700],
    ["score", ".", "."],
    ["score", "abc", null],
    ["score", "", null],
    ["chromStart", "120", 120],
    ["chromStart", "abc", null],
    ["name", "5.9", "5.9"],
    ["field7", "8.40", "8.40"],
  ])("reads %s input %j as %j", (column, input, expected) => {
    expect(parseCellValue(column, input)).toBe(expected);
  });
});

describe("findAndReplace", () => {
  it("keeps decimals when replacing inside a score", () => {
    const rows = [{ _index: 0, _rowId: "0", chrom: "chr1", score: 5.75 }];
    const result = findAndReplace(rows, ["score"], { search: "7", replace: "2", caseSensitive: false });
    expect(result[0]!.score).toBe(5.25);
  });
});
