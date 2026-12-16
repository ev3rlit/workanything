import { createServer } from "node:http";
import { policy, profile, identity } from "./policy.mjs";
import { batch, ticket, request } from "./protocol.ts";
import { Queue, Denied } from "./queue.mjs";

async function body(req) {
  if (
    req.headers["content-type"] !== "application/json" ||
    req.headers["content-encoding"]
  )
    throw new Denied(415, "FORMAT");
  const limit = 25 * 1024 * 1024;
  if (Number(req.headers["content-length"]) > limit)
    throw new Denied(413, "SIZE");
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw new Denied(413, "SIZE");
    chunks.push(chunk);
  }
  try {
    return request.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    throw new Denied(400, "FORMAT");
  }
}
export function computeHost(settings, runner) {
  const cfg = policy.parse(settings);
  const device = identity(cfg);
  const queue = new Queue(cfg, device.fingerprint, runner);
  const server = createServer(
    { requestTimeout: 30000, headersTimeout: 10000 },
    async (req, res) => {
      function reply(status, data) {
        res.writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
      }
      try {
        if (req.headers.origin !== cfg.origin) throw new Denied(403, "ORIGIN");
        res.setHeader("Access-Control-Allow-Origin", cfg.origin);
        res.setHeader("Vary", "Origin");
        if (req.method === "OPTIONS") {
          res.setHeader(
            "Access-Control-Allow-Headers",
            "authorization,content-type,x-wa-batch,x-wa-compute",
          );
          res.setHeader(
            "Access-Control-Allow-Methods",
            "GET,PUT,DELETE,OPTIONS",
          );
          res.setHeader("Access-Control-Allow-Private-Network", "true");
          return reply(204);
        }
        const owner = device.authorize(req.headers.authorization);
        if (!owner) throw new Denied(401, "ACCESS");
        if (req.url === "/v1/pulse" && req.method === "GET")
          return reply(200, {
            device: device.id,
            busy: queue.running,
            pending: queue.waiting,
          });
        if (req.url === "/v1/capabilities" && req.method === "GET") {
          const snapshot = await profile(cfg, device.id, queue);
          if (device.fingerprint() !== owner) throw new Denied(401, "ACCESS");
          return reply(200, snapshot);
        }
        const history = /^\/v1\/history\/([0-9a-f]{64})$/.exec(req.url);
        if (history && req.method === "GET")
          return reply(200, queue.history(owner, history[1]));
        const match = /^\/v1\/jobs\/([\da-f-]+)(\/result)?$/.exec(req.url);
        if (!match || !ticket.safeParse(match[1]).success)
          throw new Denied(404, "MISSING");
        const id = match[1];
        if (match[2]) {
          if (req.method === "GET") return reply(200, queue.result(owner, id));
        } else {
          switch (req.method) {
            case "GET": {
              const row = queue.find(owner, id);
              if (!row) throw new Denied(404, "MISSING");
              return reply(200, row);
            }
            case "PUT": {
              let group;
              if (req.headers["x-wa-batch"] !== undefined) {
                try {
                  group = batch.parse(JSON.parse(req.headers["x-wa-batch"]));
                } catch {
                  throw new Denied(400, "FORMAT");
                }
              }
              return reply(
                200,
                queue.submit(owner, id, await body(req), group),
              );
            }
            case "DELETE":
              return reply(200, queue.cancel(owner, id));
          }
        }
        throw new Denied(405, "METHOD");
      } catch (error) {
        if (error instanceof Denied)
          reply(error.status, { error: error.message });
        else reply(500, { error: "UNAVAILABLE" });
      }
    },
  );
  server.maxConnections = 24;
  return {
    server,
    async start() {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(cfg.port, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      });
    },
    async close() {
      if (server.listening)
        await new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        });
      await queue.close();
    },
  };
}
