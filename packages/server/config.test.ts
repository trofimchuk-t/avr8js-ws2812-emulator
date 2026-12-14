import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SKETCH_FILE_LIMITS } from "@avr8js-ws2812/engine";
import { loadConfig } from "./config.ts";

describe("loadConfig", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads the sketch limits from the environment", () => {
    vi.stubEnv("MAX_SKETCH_FILES", "200");
    vi.stubEnv("MAX_SKETCH_BYTES", "4194304");
    expect(loadConfig()).toMatchObject({ maxSketchFiles: 200, maxSketchBytes: 4194304 });
  });

  it("falls back to the defaults for missing or invalid values", () => {
    vi.stubEnv("MAX_SKETCH_FILES", "");
    vi.stubEnv("MAX_SKETCH_BYTES", "lots");
    expect(loadConfig()).toMatchObject(DEFAULT_SKETCH_FILE_LIMITS);
  });

  it("reads the compile service URL without a trailing slash", () => {
    vi.stubEnv("COMPILER_URL", "http://compiler:3002/");
    expect(loadConfig().compilerUrl).toBe("http://compiler:3002");
  });
});
