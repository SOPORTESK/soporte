const CACHE_NAME = "sekunet-app-v7";
const PRECACHE = [
  "/",
  "/login",
  "/inbox",
  "/icon-app-512.png",
  "/icon-app-192.png",
  "/icon-splash.png",
  "/splash-mobile.png",
  "/splash-desktop.png",
  "/manifest-app.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  // No interceptar Next.js chunks, HTML, ni APIs - siempre red
  if (url.pathname.startsWith("/_next/") || 
      url.pathname.startsWith("/api/") ||
      url.pathname.endsWith(".html") ||
      url.pathname === "/" ||
      url.pathname.startsWith("/login") ||
      url.pathname.startsWith("/inbox") ||
      url.pathname.startsWith("/mi-gestion") ||
      url.pathname.startsWith("/smart-inbox") ||
      url.pathname.startsWith("/soporte-avanzado") ||
      url.pathname.startsWith("/admin") ||
      url.pathname.startsWith("/popout/") ||
      url.pathname.startsWith("/agenda")) {
    return;
  }
  // Solo cachear recursos estáticos (imágenes, manifest, etc.)
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok && event.request.url.startsWith("http")) {
          var clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => 
        caches.match(event.request).then(cached => {
          if (cached) return cached;
          return new Response("Network error", { status: 503, statusText: "Service Unavailable" });
        })
      )
  );
});
