import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import ragLeadEndpoint from "./api/rag-lead.ts";

/**
 * Runs the real Vercel function during `vite dev` and `vite preview` so the
 * lead form works locally without a second process. Vercel serves
 * `api/rag-lead.ts` in production; this middleware just adapts Node's
 * request/response to the handler's Web-standard signature.
 */
function createRagLeadMiddleware() {
  return async function ragLeadMiddleware(req, res) {
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) {
          value.forEach((entry) => headers.append(key, entry));
        } else if (value !== undefined) {
          headers.set(key, value);
        }
      }

      const body = await readRequestBody(req);
      const url = new URL(
        req.originalUrl || req.url || "/api/rag-lead",
        `http://${req.headers.host || "localhost:5173"}`,
      );

      const request = new Request(url, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
      });

      const response = await ragLeadEndpoint.fetch(request);

      res.statusCode = response.status;
      response.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error("[rag-lead local] handler failed", error);
      res.statusCode = 500;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(
        JSON.stringify({
          ok: false,
          error: "The local lead intake handler failed. Check the server logs.",
        }),
      );
    }
  };
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function ragLeadLocalApi() {
  const middleware = createRagLeadMiddleware();

  return {
    name: "rag-lead-local-api",
    configureServer(server) {
      server.middlewares.use("/api/rag-lead", middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use("/api/rag-lead", middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), ragLeadLocalApi()],
});
