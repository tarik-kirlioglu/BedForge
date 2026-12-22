import { expect, it } from "vitest";

import { useBatchStore } from "../useBatchStore";

it("keeps extra BED columns through a batch pipeline", async () => {
  const first = "chr2\t100\t500\tp1\t250\t.\t5.12\t8.40\t6.01\t150";
  const second = "chr1\t100\t500\tp2\t90\t.\t1.10\t2.00\t3.01\t20";
  useBatchStore.setState({
    files: [{ id: "f", file: new File([`${first}\n${second}`], "a.bed"), fileName: "a.bed", status: "pending" }],
    pipeline: [{ id: "1", operationId: "sort", params: {} }, { id: "2", operationId: "dedup", params: {} }],
  });
  await useBatchStore.getState().startProcessing();
  expect(useBatchStore.getState().results[0]!.content).toBe(`${second}\n${first}`);
});
