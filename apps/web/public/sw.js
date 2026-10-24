// build-ready.mjs inserts the static and lazy application dependency graph.
const SHELL = /* WORKANYTHING_SHELL */ null;
const CACHE = SHELL ? `workanything-shell-${SHELL.version}` : "workanything-shell-unbuilt";
self.addEventListener("install", event => event.waitUntil((async () => {
  if (!SHELL) throw new Error("완료된 앱 빌드가 필요합니다");
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL.assets);
  const response = await fetch("/", { cache: "reload" });
  if (!response.ok) throw new Error("앱 셸을 저장할 수 없습니다");
  // Publish the cached index only after every static import is available.
  await cache.put("/", response);
  await self.skipWaiting();
})()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  // Retain the preceding build for open tabs during a rolling update.
  const previous = (await caches.keys()).filter(name => name.startsWith("workanything-shell-") && name !== CACHE);
  await Promise.all(previous.slice(0, -1).map(name => caches.delete(name)));
  await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/") || event.request.method !== "GET") return;
  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(async () => (await (await caches.open(CACHE)).match("/")) ?? Response.error()));
  } else if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/pdfjs/")) {
    event.respondWith((async () => {
      // These URLs are build-fingerprinted public assets. CORS Vary: Origin
      // must not distinguish SW precache from a same-origin ESM/CSS request.
      const cache = await caches.open(CACHE), cached = await cache.match(event.request, { ignoreVary: true });
      if (cached) return cached;
      try { const response = await fetch(event.request); if (response.ok) await cache.put(event.request, response.clone()); return response; }
      catch(error) { const previous = await caches.match(event.request, { ignoreVary: true }); if (previous) return previous; throw error; }
    })());
  }
});
