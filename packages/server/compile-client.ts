import type { ValidatedSketch } from "@avr8js-ws2812/engine";

/** Response of the compile service. A compiler error is a result with an empty `hex`. */
export interface CompileResult {
  stdout: string;
  stderr: string;
  hex: string;
}

/** A non-200 answer of the compile service, or no answer at all (`status` 502/504). */
export class CompileServiceError extends Error {
  readonly status: number;
  readonly retryAfter: string | undefined;

  constructor(status: number, message: string, retryAfter?: string) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export interface CompileClient {
  compile(sketch: ValidatedSketch): Promise<CompileResult>;
}

/** Talks to `packages/compiler` over HTTP (`POST {baseUrl}/compile`). */
export class HttpCompileClient implements CompileClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetch: typeof fetch;

  constructor(baseUrl: string, timeoutMs: number, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = baseUrl;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  async compile(sketch: ValidatedSketch): Promise<CompileResult> {
    let res: Response;
    try {
      res = await this.fetch(`${this.baseUrl}/compile`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ files: sketch.files, main: sketch.main }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if ((err as Error).name === "TimeoutError") {
        throw new CompileServiceError(504, "Compile service timed out");
      }
      throw new CompileServiceError(502, "Compile service is unavailable");
    }
    const body = (await res.json().catch((): null => null)) as Record<string, unknown> | null;
    if (res.ok) {
      if (
        typeof body?.stdout !== "string" ||
        typeof body.stderr !== "string" ||
        typeof body.hex !== "string"
      ) {
        throw new CompileServiceError(502, "Compile service sent a malformed response");
      }
      return { stdout: body.stdout, stderr: body.stderr, hex: body.hex };
    }
    // 400/413 (the services disagree on limits) and 503 (queue full) are meaningful to the client.
    if ([400, 413, 503].includes(res.status)) {
      const message = typeof body?.error === "string" ? body.error : `HTTP ${res.status}`;
      throw new CompileServiceError(
        res.status,
        message,
        res.headers.get("retry-after") ?? undefined,
      );
    }
    throw new CompileServiceError(502, `Compile service failed (HTTP ${res.status})`);
  }
}
