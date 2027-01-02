// The built app, with the real Worker routes over a pretend account host and transcriber.
import { createServer as createHttp } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { createServer as createVite } from "vite";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const word = (text, startMs, endMs) => ({ text, startMs, endMs });
export const TRANSCRIPT = {
  segments: [
    { startMs: 0, endMs: 1900, text: "Remind me to call Sam", words: [word("Remind", 0, 300), word("me", 300, 450), word("to", 450, 600), word("call", 600, 1100), word("Sam", 1100, 1900)] },
    { startMs: 2500, endMs: 4000, text: "about the boat.", words: [word("about", 2500, 2900), word("the", 2900, 3100), word("boat.", 3100, 4000)] },
  ],
};

export async function serve(port) {
  const vite = await createVite({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error" });
  const { createApp } = await vite.ssrLoadModule("/worker/app.ts");
  const { FakePds, FakeTranscriber, fakeSharedTakes } = await vite.ssrLoadModule("/worker/testing/fakes.ts");
  const state = { user: null, pds: new FakePds("did:plc:testperson", { "ada.test": "did:plc:ada" }) };
  // Somebody else signs in by sending this cookie.
  const ada = new FakePds("did:plc:ada");
  const isNobody = (request) => request.headers.get("cookie")?.includes("who=nobody");
  const isAda = (request) => request.headers.get("cookie")?.includes("who=ada");
  const transcriber = new FakeTranscriber(TRANSCRIPT, 1);
  const app = createApp(() => ({
    auth: {
      getOAuthSession: async (request) => (isAda(request) ? ada : state.user && !isNobody(request) ? state.pds : null),
      handle: async (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === "/auth/session" && isAda(request)) return Response.json({ authenticated: true, user: { did: ada.did, handle: "ada.test" } });
        if (pathname === "/auth/session") return Response.json(state.user && !isNobody(request) ? { authenticated: true, user: state.user } : { authenticated: false });
        if (pathname !== "/auth/logout") return null;
        state.user = null;
        return new Response(null, { status: 204 });
      },
    },
    transcriber,
    news: null,
    live: { watch: async () => new Response(null, { status: 503 }), changed: async () => {} },
    shared: fakeSharedTakes(state.pds),
    title: async () => "Call Sam about the boat",
    didDocument: null,
  }));
  const headers = Object.fromEntries(
    (await readFile("public/_headers", "utf8")).split("/sw.js")[0].split("\n").slice(1).filter(Boolean).map((line) => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim()]),
  );
  const http = createHttp(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (/^\/(api|auth)\//.test(url.pathname)) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const answer = await app.fetch(new Request(url, { method: req.method, headers: req.headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }));
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      return res.end(Buffer.from(await answer.arrayBuffer()));
    }
    const file = url.pathname === "/" ? "/index.html" : url.pathname;
    try {
      const body = await readFile(join("dist", file));
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", ...headers });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => http.listen(port, "127.0.0.1", resolve));
  return { state, transcriber, url: `http://localhost:${port}`, close: async () => (http.closeAllConnections(), http.close(), await vite.close()) };
}
