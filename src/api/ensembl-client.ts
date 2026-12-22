import { acquireToken } from "./throttle";
import type { Assembly } from "../types/genomic";

const BASE_URL = "https://rest.ensembl.org";
const GRCH37_BASE_URL = "https://grch37.rest.ensembl.org";
const MAX_RETRIES = 3;

export class EnsemblApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
    public readonly path: string,
  ) {
    super(`Ensembl API error ${status} for ${path}: ${body}`);
    this.name = "EnsemblApiError";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Build the URL that answers in the given assembly's coordinates.
 * The main server defaults to each species' current assembly: GRCh37 has its own
 * server, and GRCm38 must be requested through `coord_system_version`.
 */
function buildUrl(path: string, assembly?: Assembly): string {
  if (assembly === "GRCh37") return `${GRCH37_BASE_URL}${path}`;
  if (assembly === "GRCm38") {
    const separator = path.includes("?") ? ";" : "?";
    return `${BASE_URL}${path}${separator}coord_system_version=GRCm38`;
  }
  return `${BASE_URL}${path}`;
}

/**
 * Fetch from Ensembl REST API with rate limiting and retry on 429.
 * Pass `assembly` for every endpoint that takes coordinates without naming their assembly.
 */
export async function ensemblFetch<T>(
  path: string,
  assembly?: Assembly,
): Promise<T> {
  await acquireToken();

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const response = await fetch(buildUrl(path, assembly), {
      headers: { "Content-Type": "application/json" },
    });

    if (response.status === 429) {
      const retryAfter = parseFloat(
        response.headers.get("Retry-After") ?? "1",
      );
      await sleep(retryAfter * 1000);
      await acquireToken();
      continue;
    }

    if (!response.ok) {
      const errorBody = await response.text();
      throw new EnsemblApiError(response.status, errorBody, path);
    }

    return response.json() as Promise<T>;
  }

  throw new EnsemblApiError(429, "Max retries exceeded", path);
}
