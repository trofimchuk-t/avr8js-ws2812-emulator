import Fastify from "fastify";
import type { Compiler } from "./compiler.ts";
import { TOOLCHAIN_ID, type CompilerConfig } from "./config.ts";
import { QueueFullError } from "./semaphore.ts";
import { SketchFilesError, sketchBodyLimit, validateSketchFiles } from "@avr8js-ws2812/engine";

/**
 * Internal compile service: stateless, reachable only by the API server (`packages/server`).
 * It validates the sketch again, since it must not rely on the caller for its own limits.
 */
export function buildApp(config: CompilerConfig, compiler: Compiler) {
  const app = Fastify({
    logger: process.env.NODE_ENV !== "test",
    bodyLimit: sketchBodyLimit(config),
  });

  // Body: `{ files: [{ name, content }], main? }`.
  app.post("/compile", async (request, reply) => {
    const body = (request.body ?? {}) as { files?: unknown; main?: unknown };
    try {
      return await compiler.compile(validateSketchFiles(body.files, body.main, config));
    } catch (err) {
      if (err instanceof SketchFilesError) {
        return reply.code(err.status).send({ error: err.message });
      }
      if (err instanceof QueueFullError) {
        return reply
          .code(503)
          .header("Retry-After", "5")
          .send({ error: "Too many builds, try again shortly" });
      }
      throw err;
    }
  });

  app.get("/health", async () => ({ ok: true, toolchain: TOOLCHAIN_ID }));

  return app;
}
