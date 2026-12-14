import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import {
  CompileServiceError,
  HttpCompileClient,
  type CompileClient,
  type CompileResult,
} from "./compile-client.ts";
import { loadConfig } from "./config.ts";
import { memoryProjects } from "./projects/test-helpers.ts";
import { buildApp as buildCompilerApp } from "../compiler/app.ts";
import { Compiler, type Exec } from "../compiler/compiler.ts";
import { loadConfig as loadCompilerConfig } from "../compiler/config.ts";
import type { ValidatedSketch } from "@avr8js-ws2812/engine";

const config = { ...loadConfig(), maxSketchBytes: 1000, maxSketchFiles: 4 };

function fakeClient(seen: ValidatedSketch[] = []): CompileClient {
  return {
    async compile(sketch) {
      seen.push(sketch);
      return { stdout: "", stderr: "", hex: ":00000001FF\n" };
    },
  };
}

describe("POST /api/compile", () => {
  const app = buildApp(config, fakeClient(), memoryProjects());
  const post = (payload: unknown) =>
    app.inject({ method: "POST", url: "/api/compile", payload: payload as object });

  it("compiles a sketch", async () => {
    const res = await post({ sketch: "void setup(){}" });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(["hex", "stderr", "stdout"]);
  });

  it("forwards only validated sketches", async () => {
    const seen: ValidatedSketch[] = [];
    const app = buildApp(config, fakeClient(seen), memoryProjects());
    await app.inject({ method: "POST", url: "/api/compile", payload: { sketch: "x" } });
    await app.inject({ method: "POST", url: "/api/compile", payload: { sketch: " " } });
    expect(seen).toEqual([{ main: "sketch.ino", files: [{ name: "sketch.ino", content: "x" }] }]);
  });

  it("rejects a missing or empty sketch", async () => {
    expect((await post({})).statusCode).toBe(400);
    expect((await post({ sketch: "  " })).statusCode).toBe(400);
    expect((await post({ sketch: 5 })).statusCode).toBe(400);
  });

  it("rejects an oversized sketch", async () => {
    expect((await post({ sketch: "a".repeat(1001) })).statusCode).toBe(413);
    const files = [
      { name: "a.ino", content: "a".repeat(600) },
      { name: "b.h", content: "b".repeat(600) },
    ];
    expect((await post({ files })).statusCode).toBe(413);
  });

  it("compiles several files", async () => {
    const files = [
      { name: "a.ino", content: "void setup(){}" },
      { name: "b.h", content: "" },
    ];
    expect((await post({ files })).statusCode).toBe(200);
    expect((await post({ files, main: "a.ino" })).statusCode).toBe(200);
  });

  it("rejects bad file lists", async () => {
    const ino = { name: "a.ino", content: "x" };
    const bad: unknown[] = [
      { files: [] },
      { files: "a" },
      { files: [{ name: "a.ino" }] },
      { files: [{ name: "../a.ino", content: "x" }] },
      { files: [{ name: "src/a.ino", content: "x" }] },
      { files: [{ name: ".a.ino", content: "x" }] },
      { files: [{ name: "a.txt", content: "x" }] },
      { files: [{ name: "a.INO", content: "x" }] },
      { files: [ino, { name: "A.ino", content: "y" }] },
      { files: [ino, { name: "b.ino", content: "y" }] },
      { files: [ino], main: "b.ino" },
      { files: [{ name: "a.h", content: "x" }] },
      { files: [{ name: "a.ino", content: " " }] },
      { files: Array.from({ length: 5 }, (_, i) => ({ name: `f${i}.h`, content: "" })) },
    ];
    for (const payload of bad) {
      expect((await post(payload)).statusCode, JSON.stringify(payload)).toBe(400);
    }
  });
});

describe("POST /api/compile errors of the compile service", () => {
  const failing = (err: Error) =>
    buildApp(
      config,
      {
        compile: async () => {
          throw err;
        },
      },
      memoryProjects(),
    );
  const post = (app: ReturnType<typeof buildApp>) =>
    app.inject({ method: "POST", url: "/api/compile", payload: { sketch: "void setup(){}" } });

  it("passes on a full queue with Retry-After", async () => {
    const res = await post(failing(new CompileServiceError(503, "busy", "5")));
    expect(res.statusCode).toBe(503);
    expect(res.headers["retry-after"]).toBe("5");
  });

  it("answers 502 when the service is unreachable", async () => {
    const res = await post(failing(new CompileServiceError(502, "Compile service is unavailable")));
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toContain("unavailable");
  });
});

describe("HttpCompileClient against the compile service", () => {
  // The real compile service app, with arduino-cli replaced by a stub.
  const exec: Exec = async (_file, args) => {
    const dir = args[args.length - 1];
    const out = args[args.indexOf("--output-dir") + 1];
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(out, { recursive: true });
    const id = dir.slice(dir.lastIndexOf("/") + 1);
    await writeFile(`${out}/${id}.ino.hex`, ":00000001FF\n");
    return { stdout: "Sketch uses 10 bytes\n", stderr: "" };
  };
  const compilerConfig = { ...loadCompilerConfig(), maxSketchBytes: 1000, maxSketchFiles: 4 };
  const service = buildCompilerApp(compilerConfig, new Compiler(compilerConfig, exec));
  let baseUrl = "";

  beforeAll(async () => {
    await service.listen({ port: 0, host: "127.0.0.1" });
    baseUrl = `http://127.0.0.1:${(service.server.address() as AddressInfo).port}`;
  });
  afterAll(() => service.close());

  const sketch: ValidatedSketch = {
    main: "a.ino",
    files: [
      { name: "a.ino", content: "void setup(){}" },
      { name: "b.h", content: "" },
    ],
  };

  it("compiles through the API route", async () => {
    const app = buildApp(config, new HttpCompileClient(baseUrl, 5000), memoryProjects());
    const res = await app.inject({
      method: "POST",
      url: "/api/compile",
      payload: { files: sketch.files, main: "a.ino" },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as CompileResult;
    expect(body.hex).toContain(":00000001FF");
    expect(body.stdout).toBe("Sketch uses 10 bytes");
  });

  it("passes on the service's own validation errors", async () => {
    const big = { main: "a.ino", files: [{ name: "a.ino", content: "a".repeat(2000) }] };
    const err = await new HttpCompileClient(baseUrl, 5000).compile(big).catch((e) => e);
    expect(err).toBeInstanceOf(CompileServiceError);
    expect(err.status).toBe(413);
  });

  it("reports an unreachable service as 502", async () => {
    // Port 1 is never listening.
    const err = await new HttpCompileClient("http://127.0.0.1:1", 5000)
      .compile(sketch)
      .catch((e) => e);
    expect(err).toBeInstanceOf(CompileServiceError);
    expect(err.status).toBe(502);
  });

  it("reports a slow service as 504", async () => {
    // Never answers; rejects only when the client's timeout aborts it.
    const never: typeof fetch = (_input, init) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)),
      );
    const err = await new HttpCompileClient(baseUrl, 20, never).compile(sketch).catch((e) => e);
    expect(err.status).toBe(504);
  });

  it("rejects a malformed answer", async () => {
    const odd: typeof fetch = async () => new Response(JSON.stringify({ hex: 1 }));
    const err = await new HttpCompileClient(baseUrl, 5000, odd).compile(sketch).catch((e) => e);
    expect(err.status).toBe(502);
  });
});
