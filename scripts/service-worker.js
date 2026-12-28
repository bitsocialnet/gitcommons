// The build supplies VERSION, PRECACHE and LATER, the files to keep once something loads them.
// Scope caches to this installation.
const scope = self.registration.scope;
const prefix = "gitcommons:" + scope + ":";
const version = prefix + VERSION;
const precache = PRECACHE.map((file) => new URL(file, scope).href);
const shell = new Set([...precache, ...LATER.map((file) => new URL(file, scope).href)]);
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(version);
      for (let i = 0; i < precache.length; i += 24) {
        await cache.addAll(
          precache.slice(i, i + 24).map((url) => new Request(url, { cache: "reload" })),
        );
      }
    })(),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith(prefix) && name !== version)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(scope) || request.headers.has("range"))
    return;
  const url = new URL(request.url);
  if (request.mode === "navigate") {
    // SPA fragment routes must all resolve to the same cached entry point.
    url.hash = "";
    if (url.pathname === new URL(scope).pathname) url.pathname += "index.html";
    if (url.pathname === new URL("index.html", scope).pathname) url.search = "";
  }
  const relative = url.href.slice(scope.length);
  const mirror = /^mirrors?\/(?:[a-z0-9._-]+\/)*[a-z0-9._-]+\.(?:json|bin)$/i.test(relative);
  if (!shell.has(url.href) && !mirror) return;
  event.respondWith(
    (async () => {
      // Load the page itself from the network first, so a new deployment, rollback or
      // configuration change reaches installed browsers on the next visit. The cached
      // entry point, which matches the cached assets, remains the offline fallback.
      if (request.mode === "navigate") {
        try {
          const response = await fetch(request);
          if (response.ok) return response;
        } catch {
          /* Offline or unreachable: use the installed copy. */
        }
      }
      const cache = await caches.open(version);
      const hit = await cache.match(url.href);
      if (hit) return hit;
      const response = await fetch(request);
      // Compressed responses often have no length. The app's own files are known, so only a
      // mirror's files need the limit.
      const size = Number(response.headers.get("content-length"));
      if (
        response.ok &&
        !response.redirected &&
        (shell.has(url.href) || (size > 0 && size <= 4194304)) &&
        !response.headers.get("content-type")?.includes("text/html")
      ) {
        try {
          await cache.put(url.href, response.clone());
        } catch {
          /* Quota limits must not block reading. */
        }
      }
      return response;
    })(),
  );
});
