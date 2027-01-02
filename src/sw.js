// Opens the app with no connection. Only the app's own files: never takes, and never anything under /api or /auth.
const CACHE = "takes-__VERSION__";
const FILES = "__FILES__";

/**
 * Keeps this version's files, all of them or none. In the middle of a deploy the server can
 * answer with another version, and a mix of the two is an app that never opens.
 */
async function fill() {
  const found = await Promise.all(
    FILES.map(async (file) => {
      const res = await fetch(file, { cache: "reload" });
      const isPage = (res.headers.get("content-type") ?? "").includes("text/html");
      if (!res.ok || isPage !== (file === "/")) throw new Error(`${file} isn't right`);
      return [file, res];
    }),
  );
  const home = await found.find(([file]) => file === "/")[1].clone().text();
  for (const [, file] of home.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) if (!FILES.includes(file)) throw new Error("another version's home page");
  const cache = await caches.open(CACHE);
  await Promise.all(found.map(([file, res]) => cache.put(file, res)));
}

// If this fails, the browser keeps the version it has and tries again later.
self.addEventListener("install", (event) => event.waitUntil(fill()));

// A new version takes over once every tab of the old one is closed, so it never changes mid-recording.
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith("takes-") && name !== CACHE).map((name) => caches.delete(name)))));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || /^\/(api|auth|hooks|\.well-known)\//.test(url.pathname)) return;
  // "Try again" on a page that didn't open: whatever is kept may be why.
  if (event.request.mode === "navigate" && url.searchParams.has("fresh")) {
    event.respondWith(
      (async () => {
        const found = await fetch(event.request, { cache: "reload" }).catch(() => null);
        // With no connection, what's kept is all there is.
        if (!found?.ok) return (await caches.match("/")) ?? Response.error();
        await caches.delete(CACHE);
        // Kept again only if the server still has this version. If not, the new one is on its way.
        event.waitUntil(fill().catch(() => {}));
        return found;
      })(),
    );
    return;
  }
  const wanted = event.request.mode === "navigate" ? "/" : event.request;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const kept = await cache.match(wanted);
      if (kept) return kept;
      const found = await fetch(event.request);
      if (found.ok && url.pathname.endsWith(".woff2")) event.waitUntil(cache.put(event.request, found.clone()));
      return found;
    }),
  );
});
