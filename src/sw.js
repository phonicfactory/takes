// Opens the app with no connection. Only the app's own files: never takes, and never anything under /api or /auth.
const CACHE = "takes-__VERSION__";
const FILES = "__FILES__";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});

// A new version takes over once every tab of the old one is closed, so it never changes mid-recording.
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith("takes-") && name !== CACHE).map((name) => caches.delete(name)))));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || /^\/(api|auth|\.well-known)\//.test(url.pathname)) return;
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
