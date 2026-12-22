import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseContent } from "../../parsers/parse-file";
import { useFileStore } from "../../stores/useFileStore";
import { SPECIES_LIST } from "../../types/genomic";
import { runAnnotateGenes } from "../annotate-genes";
import { dispatchOperation } from "../batch-dispatcher";
import { runCleanIntergenic } from "../clean-intergenic";
import type { BatchOperationId } from "../../types/batch";

const HG19_TP53 = "chr17\t7577498\t7577608";
const gene = (name: string) => [{ external_name: name, biotype: "protein_coding", gene_id: "x" }];

/** Stand-in for Ensembl: answers depend on which assembly the request reaches */
function fakeEnsembl(input: string): Response {
  const url = new URL(input);
  // Ensembl separates parameters with ";", which URLSearchParams does not split
  const isGrcm38 = /[?;&]coord_system_version=GRCm38(;|&|$)/.test(url.search);

  if (url.pathname.startsWith("/map/")) {
    return Response.json({
      mappings: [{
        original: { start: 7577499, end: 7577608 },
        mapped: { seq_region_name: "17", start: 7674181, end: 7674290, strand: 1 },
      }],
    });
  }
  if (url.pathname.startsWith("/sequence/")) {
    return Response.json({ seq: isGrcm38 || url.hostname === "grch37.rest.ensembl.org" ? "GGGG" : "AAAA" });
  }
  if (url.hostname === "grch37.rest.ensembl.org") {
    return Response.json(url.pathname.includes("17:7577499-7577608") ? gene("TP53") : []);
  }
  if (url.pathname.includes("/mouse/")) {
    return Response.json(isGrcm38 ? gene("Trp53") : []);
  }
  return Response.json(url.pathname.includes("17:7674181-7674290") ? gene("TP53") : []);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(fakeEnsembl(url))));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function dispatch(
  operationId: BatchOperationId,
  bed: string,
  assembly: string,
  species: string,
  params: Record<string, unknown> = {},
) {
  const parsed = parseContent(bed, "a.bed");
  return dispatchOperation(
    { operationId, params }, parsed.rows, parsed.columns, parsed.fileFormat, parsed,
    assembly, true, species, undefined, () => {}, () => false,
  );
}

describe("batch operations query the selected assembly", () => {
  it("annotates GRCh37 regions with GRCh37 genes", async () => {
    const result = await dispatch("annotate", HG19_TP53, "GRCh37", "human");
    expect(result.rows[0]!.name).toBe("TP53");
  });

  it("annotates GRCm38 regions with GRCm38 genes", async () => {
    const result = await dispatch("annotate", "chr11\t69580358\t69580369", "GRCm38", "mouse");
    expect(result.rows[0]!.name).toBe("Trp53");
  });

  it("keeps genic GRCh37 regions when cleaning intergenic rows", async () => {
    const result = await dispatch("clean-intergenic", HG19_TP53, "GRCh37", "human");
    expect(result.rows).toHaveLength(1);
  });

  it.each([["GRCh37", "human"], ["GRCm38", "mouse"]])(
    "computes GC content from the %s sequence",
    async (assembly, species) => {
      const result = await dispatch("gc-content", HG19_TP53, assembly, species);
      expect(result.rows[0]!.gc_content).toBe("100.0%");
    },
  );

  it("reports the target assembly after LiftOver so later steps use it", async () => {
    const lifted = await dispatch("liftover", HG19_TP53, "GRCh37", "human", { targetAssembly: "GRCh38" });
    expect(lifted.assembly).toBe("GRCh38");
  });

  it("leaves the assembly unchanged for other operations", async () => {
    const sorted = await dispatch("sort", HG19_TP53, "GRCh37", "human");
    expect(sorted.assembly).toBe("GRCh37");
  });
});

describe("editor operations query the selected assembly", () => {
  beforeEach(() => {
    const parsed = parseContent(HG19_TP53, "a.bed");
    useFileStore.setState({ rows: parsed.rows, columns: parsed.columns, fileFormat: "bed3" });
  });

  it("annotates GRCh37 regions with GRCh37 genes", async () => {
    await runAnnotateGenes(useFileStore.getState().rows, "GRCh37", "bed3");
    expect(useFileStore.getState().rows[0]!.name).toBe("TP53");
  });

  it("does not delete genic GRCh37 regions as intergenic", async () => {
    await runCleanIntergenic(useFileStore.getState().rows, "GRCh37", true, "bed3");
    expect(useFileStore.getState().rows).toHaveLength(1);
  });
});

describe("batch pipeline", () => {
  it("annotates against the lifted assembly after a LiftOver step", async () => {
    const { useBatchStore } = await import("../../stores/useBatchStore");
    useBatchStore.setState({
      files: [{ id: "f", file: new File([HG19_TP53], "a.bed"), fileName: "a.bed", status: "pending" }] as never,
      species: SPECIES_LIST[0]!,
      assembly: "GRCh37",
      pipeline: [
        { id: "1", operationId: "liftover", params: { targetAssembly: "GRCh38" } },
        { id: "2", operationId: "annotate", params: {} },
      ] as never,
    });
    await useBatchStore.getState().startProcessing();
    expect(useBatchStore.getState().results[0]?.content).toBe("chr17\t7674180\t7674290\tTP53");
  });
});
