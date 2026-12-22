import { afterEach, expect, it, vi } from "vitest";

import { parseContent } from "../../parsers/parse-file";
import { SPECIES_LIST } from "../../types/genomic";
import { openInBrowser } from "../ensembl-link";

afterEach(() => { vi.unstubAllGlobals(); });

it("uses UCSC chromosome names and coordinates in UCSC links", () => {
  const open = vi.fn();
  vi.stubGlobal("window", { open });
  const mouse = SPECIES_LIST.find((s) => s.id === "mouse")!;
  openInBrowser(parseContent("MT\t10\t20", "a.bed").rows, "bed3", mouse, "GRCm38");
  expect(open.mock.calls[0]![0]).toMatch(/position=chrM%3A11-20$/);
});

it.each([
  ["human", "GRCh38", "https://www.ensembl.org/Homo_sapiens/"],
  ["human", "GRCh37", "https://grch37.ensembl.org/Homo_sapiens/"],
  ["mouse", "GRCm39", "https://www.ensembl.org/Mus_musculus/"],
  ["mouse", "GRCm38", "https://genome.ucsc.edu/cgi-bin/hgTracks?db=mm10&position=chr1%3A"],
  ["a_thaliana", "TAIR10", "https://plants.ensembl.org/Arabidopsis_thaliana/"],
])("opens %s %s regions in the matching browser", (speciesId, assembly, expected) => {
  const open = vi.fn();
  vi.stubGlobal("window", { open });
  const species = SPECIES_LIST.find((s) => s.id === speciesId)!;
  const { rows } = parseContent("chr1\t10\t20\nchr1\t30\t40", "a.bed");
  openInBrowser(rows.slice(0, 1), "bed3", species, assembly);
  openInBrowser(rows, "bed3", species, assembly);
  expect(open).toHaveBeenCalledTimes(2);
  for (const [url] of open.mock.calls) expect(url).toContain(expected);
});
