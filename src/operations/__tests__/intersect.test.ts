import { describe, expect, it } from "vitest";

import { intersectRows } from "../intersect";
import type { GenomicRow } from "../../types/genomic";

function bedRows(intervals: Array<[number, number]>): GenomicRow[] {
  return intervals.map(([start, end], i) => ({
    _index: i,
    _rowId: String(i),
    chrom: "chr1",
    chromStart: start,
    chromEnd: end,
  }));
}

/** Deterministic PRNG so failures are reproducible */
function createRandom(seed: number): (max: number) => number {
  let state = seed;
  return (max) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * max);
  };
}

describe("intersectRows (overlap)", () => {
  const nestedTargets = bedRows([[0, 1000], [10, 20], [30, 40]]);

  it("keeps a row overlapping only a long interval that contains shorter ones", () => {
    const kept = intersectRows(bedRows([[500, 510]]), "bed3", nestedTargets, "bed3", "keep", "overlap");
    expect(kept).toHaveLength(1);
  });

  it("subtracts a row overlapping only a long interval that contains shorter ones", () => {
    const kept = intersectRows(bedRows([[500, 510]]), "bed3", nestedTargets, "bed3", "remove", "overlap");
    expect(kept).toHaveLength(0);
  });

  it("does not treat adjacent half-open intervals as overlapping", () => {
    const kept = intersectRows(bedRows([[0, 10], [20, 30]]), "bed3", bedRows([[10, 20]]), "bed3", "keep", "overlap");
    expect(kept).toHaveLength(0);
  });

  it("agrees with pairwise comparison on random intervals", () => {
    const random = createRandom(42);
    function randomRows(): GenomicRow[] {
      return bedRows(
        Array.from({ length: 50 }, () => {
          const start = random(10000);
          return [start, start + 1 + random(random(5) === 0 ? 500 : 100)];
        }),
      );
    }

    for (let trial = 0; trial < 300; trial++) {
      const rows = randomRows();
      const targets = randomRows();
      const expected = rows.filter((a) =>
        targets.some(
          (b) =>
            Number(a.chromStart) < Number(b.chromEnd) &&
            Number(b.chromStart) < Number(a.chromEnd),
        ),
      );
      expect(intersectRows(rows, "bed3", targets, "bed3", "keep", "overlap")).toEqual(expected);
    }
  });
});
