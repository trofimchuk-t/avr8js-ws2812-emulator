import Fastify from "fastify";
import { CompileServiceError, type CompileClient } from "./compile-client.ts";
import type { ServerConfig } from "./config.ts";
import { registerProjectRoutes } from "./projects/routes.ts";
import type { ProjectService } from "./projects/service.ts";
import { SketchFilesError, sketchBodyLimit, validateSketchFiles } from "@avr8js-ws2812/engine";

export function buildApp(config: ServerConfig, compiler: CompileClient, projects: ProjectService) {
  const app = Fastify({
    logger: process.env.NODE_ENV !== "test",
    bodyLimit: sketchBodyLimit(config),
  });

  // Validated here, then built by the compile service (`packages/compiler`), which runs in its
  // own container without the project data.
  // Body: `{ files: [{ name, content }], main? }`, or the single-file form `{ sketch }`.
  app.post("/api/compile", async (request, reply) => {
    const body = (request.body ?? {}) as { sketch?: unknown; files?: unknown; main?: unknown };
    try {
      let sketch;
      if (body.files !== undefined) {
        sketch = validateSketchFiles(body.files, body.main, config);
      } else if (typeof body.sketch === "string") {
        sketch = validateSketchFiles(
          [{ name: "sketch.ino", content: body.sketch }],
          undefined,
          config,
        );
      } else {
        return reply.code(400).send({ error: "`files` or `sketch` is required" });
      }
      return await compiler.compile(sketch);
    } catch (err) {
      if (err instanceof SketchFilesError) {
        return reply.code(err.status).send({ error: err.message });
      }
      if (err instanceof CompileServiceError) {
        if (err.status >= 500 && err.status !== 503) request.log.error(err.message);
        if (err.retryAfter) reply.header("Retry-After", err.retryAfter);
        return reply.code(err.status).send({ error: err.message });
      }
      throw err;
    }
  });

  registerProjectRoutes(app, projects);

  app.get("/api/health", async () => ({ ok: true }));

  return app;
}
