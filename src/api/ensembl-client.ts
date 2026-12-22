import { acquireToken } from "./throttle";
import type { Assembly } from "../types/genomic";

const BASE_URL = "https://rest.ensembl.org";
const GRCH37_BASE_URL = "https://grch37.rest.ensembl.org";
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 500;
/** Gateway errors that usually clear up on their own */
const TRANSIENT_STATUSES = new Set([502, 503, 504]);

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
 * Fetch from Ensembl REST API with rate limiting. Retries on 429, dropped
 * connections and gateway errors, then throws the last error.
 * Pass `assembly` for every endpoint that takes coordinates without naming their assembly.
 */
export async function ensemblFetch<T>(
  path: string,
  assembly?: Assembly,
): Promise<T> {
  const url = buildUrl(path, assembly);
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await acquireToken();
    let retryDelay = RETRY_DELAY_MS * attempt;

    try {
      const response = await fetch(url, {
        headers: { "Content-Type": "application/json" },
      });
      if (response.ok) return (await response.json()) as T;

      const error = new EnsemblApiError(response.status, await response.text(), path);
      if (response.status === 429) {
        retryDelay = parseFloat(response.headers.get("Retry-After") ?? "1") * 1000;
      } else if (!TRANSIENT_STATUSES.has(response.status)) {
        throw error;
      }
      lastError = error;
    } catch (error) {
      // fetch() rejects with a TypeError when the connection fails
      if (!(error instanceof TypeError)) throw error;
      lastError = error;
    }

    if (attempt < MAX_ATTEMPTS) await sleep(retryDelay);
  }

  throw lastError;
}
