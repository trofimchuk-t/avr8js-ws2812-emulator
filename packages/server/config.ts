import { resolve } from "node:path";
import { DEFAULT_SKETCH_FILE_LIMITS } from "@avr8js-ws2812/engine";

export interface ServerConfig {
  /** Total size of all files of one sketch, in UTF-8 bytes (`MAX_SKETCH_BYTES`). */
  maxSketchBytes: number;
  /** Number of files in one sketch (`MAX_SKETCH_FILES`). */
  maxSketchFiles: number;
  /** Base URL of the compile service (`packages/compiler`). */
  compilerUrl: string;
  /** How long `/api/compile` waits for the compile service, queueing included. */
  compileTimeoutMs: number;
  /** Holds the SQLite file and the sketch files. */
  dataDir: string;
  ownerId: string;
}

function int(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function loadConfig(): ServerConfig {
  return {
    maxSketchBytes: int("MAX_SKETCH_BYTES", DEFAULT_SKETCH_FILE_LIMITS.maxSketchBytes),
    maxSketchFiles: int("MAX_SKETCH_FILES", DEFAULT_SKETCH_FILE_LIMITS.maxSketchFiles),
    compilerUrl: (process.env.COMPILER_URL ?? "http://127.0.0.1:3002").replace(/\/+$/, ""),
    // Below nginx's proxy_read_timeout (90 s), so the client gets this server's answer.
    compileTimeoutMs: int("COMPILE_TIMEOUT_MS", 85_000),
    dataDir: resolve(process.env.DATA_DIR ?? "data"),
    // Authentication is deferred: every project belongs to this one user.
    ownerId: "local",
  };
}
