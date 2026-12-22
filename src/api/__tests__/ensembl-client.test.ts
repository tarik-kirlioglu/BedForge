import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ensemblFetch } from "../ensembl-client";

type Reply = () => Promise<Response>;
const ok: Reply = async () => Response.json({ value: 1 });
const status = (code: number): Reply => async () => new Response("error", { status: code });
const dropped: Reply = async () => { throw new TypeError("Failed to fetch"); };

/** Answer successive requests with the given replies; the last one repeats */
function stubReplies(...replies: Reply[]): ReturnType<typeof vi.fn> {
  let call = 0;
  const fetchMock = vi.fn(() => replies[Math.min(call++, replies.length - 1)]!());
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Settle a request while fast-forwarding through retry delays */
async function settle(): Promise<unknown> {
  const outcome = ensemblFetch("/x").catch((error: unknown) => error);
  await vi.runAllTimersAsync();
  return outcome;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ensemblFetch retries", () => {
  it.each([
    ["a dropped connection", dropped],
    ["502", status(502)],
    ["503", status(503)],
    ["504", status(504)],
    ["429", status(429)],
  ])("recovers from %s", async (_name, failure) => {
    stubReplies(failure, ok);
    expect(await settle()).toEqual({ value: 1 });
  });

  it("reports the original connection error when it never recovers", async () => {
    const fetchMock = stubReplies(dropped);
    expect(await settle()).toBeInstanceOf(TypeError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("reports the server error when it never recovers", async () => {
    stubReplies(status(503));
    expect(await settle()).toMatchObject({ status: 503 });
  });

  it("does not retry a rejected request", async () => {
    const fetchMock = stubReplies(status(400), ok);
    expect(await settle()).toMatchObject({ status: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
