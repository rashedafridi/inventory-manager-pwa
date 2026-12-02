// import { log } from "@/utils/log";
const log = {
  isDev: process.env.NEXT_PUBLIC_ENABLE_LOGS === "true" ? true : false, // Set to false in production to disable logs

  log(...args: unknown[]) {
    if (this.isDev) {
      console.log(`[LOG ${new Date().toISOString()}]:`, ...args);
    }
  },

  warn(...args: unknown[]) {
    if (this.isDev) {
      console.warn(`[WARN ${new Date().toISOString()}]:`, ...args);
    }
  },

  error(...args: unknown[]) {
    // Usually keep errors enabled even in production
    if (this.isDev) {
    console.error(`[ERROR ${new Date().toISOString()}]:`, ...args);
    }
  }
};
/* Inventory Manager service worker. Bump CACHE_VERSION when changing this file. */
const CACHE_VERSION = "v1-__hash__";

// Load the FCM background handler into this existing PWA worker; do not register a second worker.
try {
  importScripts("/firebase-messaging-sw.js");
} catch (error) {
  log.warn("FCM background messaging is unavailable:", error);
}
const CACHE_PREFIX = "inventory-manager-pwa-";
const STATIC_CACHE = `${CACHE_PREFIX}static-${CACHE_VERSION}`;
const SHELL_CACHE = `${CACHE_PREFIX}shell-${CACHE_VERSION}`;
const OFFLINE_URL = "/offline";
// const OFFLINE_URL = "/offline.html";
const BACKGROUND_SYNC_TAG = "inventory-manager-sync";
const APP_STATIC_PATHS = "__APP_STATIC_PATHS__";
const APP_SHELL_PATHS = new Set("__APP_SHELL_PATHS__");

const MAX_STATIC_ENTRIES = 200;
const pendingSyncAcks = new Map();

function normalizePath(pathname) {
  if (pathname === "/") return "/";
  return pathname.replace(/\/+$/, "");
}

// async function precacheAppShell(cache) {
//   const paths = Array.from(APP_SHELL_PATHS);
//   await Promise.allSettled(
//     paths.map(async (routePath) => {
//       const request = new Request(routePath, { cache: "reload" });
//       const response = await fetch(request);
//       if (!response.ok || response.type !== "basic") return;
//       if (response.headers.has("set-cookie")) return;
//       const cacheControl = response.headers.get("cache-control") || "";
//       if (/no-store/i.test(cacheControl)) return;
//       await cache.put(request, response);
//     })
//   );
// }

async function cacheAssetList(urls) {
  const [staticCache, shellCache] = await Promise.all([
    caches.open(STATIC_CACHE),
    caches.open(SHELL_CACHE),
  ]);

  await Promise.allSettled(
    urls.map(async (targetUrl) => {
      const request = new Request(targetUrl, { cache: "reload" });
      const response = await fetch(request);
      if (!response.ok || response.type !== "basic") return;
      if (response.headers.has("set-cookie")) return;

      const cacheControl = response.headers.get("cache-control") || "";
      if (/no-store/i.test(cacheControl)) return;

      const targetCache =
        targetUrl.startsWith("/_next/static/") ||
        targetUrl.startsWith("/icon/") ||
        targetUrl === OFFLINE_URL
          ? staticCache
          : shellCache;

      await targetCache.put(request, response);
    }),
  );
}

async function getCachedShellResponse(request) {
  const shell = await caches.open(SHELL_CACHE);
  const url = new URL(request.url);
  const normalizedPathname = normalizePath(url.pathname);
  const canonicalUrl = `${self.location.origin}${normalizedPathname}`;

  return (
    (await shell.match(canonicalUrl, { ignoreSearch: true })) ||
    (await shell.match(request, { ignoreSearch: true }))
  );
}

// self.addEventListener("install", (event) => {
//   event.waitUntil((async () => {
//     const cache = await caches.open(STATIC_CACHE);
//     await cache.addAll([
//       OFFLINE_URL,
//       "/icon/web-app-manifest-192x192.png",
//       "/icon/web-app-manifest-512x512.png",
//       "/icon/maskable-512x512.png",
//       "/icon/logo.svg",
//       "/favicon.ico",
//       "/manifest.webmanifest",
//     ]);
//   })());
// });
async function putIfSafe(cache: Cache, url: string) {
  const request = new Request(url, { cache: "reload" });
  const response = await fetch(request);
  if (!response.ok || response.type !== "basic") return;
  if (response.headers.has("set-cookie")) return;

  const cacheControl = response.headers.get("cache-control") || "";
  if (/no-store/i.test(cacheControl)) return;

  await cache.put(request, response);
}
function normalizeRoutePath(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  return pathname.endsWith("/") ? pathname : `${pathname}/`;
}
async function matchOfflineShell(
  request: Request,
): Promise<Response | undefined> {
  const shell = await caches.open(SHELL_CACHE);
  const url = new URL(request.url);
  const normalizedUrl = `${self.location.origin}${normalizeRoutePath(url.pathname)}`;

  return (
    (await shell.match(normalizedUrl, { ignoreSearch: true })) ||
    (await shell.match(request, { ignoreSearch: true }))
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const [staticCache, shellCache] = await Promise.all([
        caches.open(STATIC_CACHE),
        caches.open(SHELL_CACHE),
      ]);

      const coreStatic = [
        OFFLINE_URL,
        "/icon/web-app-manifest-192x192.png",
        "/icon/web-app-manifest-512x512.png",
        "/icon/maskable-512x512.png",
        "/icon/logo.svg",
        "/favicon.ico",
        "/manifest.webmanifest",
      ];

      let manifestRoutes = Array.from(APP_SHELL_PATHS);
      let manifestAssets: string[] = APP_STATIC_PATHS;

      // try {
      //   const res = await fetch("/precache-manifest.json", {
      //     cache: "no-store",
      //   });
      //   if (res.ok) {
      //     const data = await res.json();
      //     if (Array.isArray(data.routes))
      //       manifestRoutes = [...new Set([...manifestRoutes, ...data.routes])];
      //     if (Array.isArray(data.assets)) manifestAssets = data.assets;
      //   }
      // } catch {
      //   // Fallback to APP_SHELL_PATHS if manifest fetch fails
      // }

      await Promise.allSettled([
        ...coreStatic.map((u) => putIfSafe(staticCache, u)),
        ...manifestAssets.map((u) => putIfSafe(staticCache, u)),
        ...manifestRoutes.map((u) => putIfSafe(shellCache, u)),
      ]);
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(
            (name) =>
              name.startsWith(CACHE_PREFIX) &&
              name !== STATIC_CACHE &&
              name !== SHELL_CACHE,
          )
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  const message = event.data;
  if (!message || typeof message !== "object") return;

  if (message.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }

  if (
    message.type === "PWA_BACKGROUND_SYNC_RESULT" &&
    typeof message.requestId === "string"
  ) {
    const pending = pendingSyncAcks.get(message.requestId);
    if (pending) {
      pendingSyncAcks.delete(message.requestId);
      clearTimeout(pending.timeout);
      if (message.success === true) pending.resolve();
      else
        pending.reject(
          new Error(
            "The application could not complete background synchronization.",
          ),
        );
    }
  }
});

function isSafeStaticRequest(request, url) {
  log.log("url being chacked for safe for static :>> ", url.href);
  if (request.method !== "GET" || url.origin !== self.location.origin)
    return false;
  if (request.headers.has("authorization")) return false;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/__/"))
    return false;
  if (url.pathname.startsWith("/_next/static/")) return true;
  if (url.pathname.startsWith("/icon/")) return true;
  if (url.pathname.includes(".txt")) return true;
  return ["/favicon.ico", "/manifest.webmanifest"].includes(url.pathname);
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.type !== "basic") return false;
  if (response.headers.has("set-cookie")) return false;
  const cacheControl = response.headers.get("cache-control") || "";
  return !/no-store|private/i.test(cacheControl);
}

async function cacheStaticResponse(request, response) {
  if (!isCacheableResponse(response)) return;
  const cache = await caches.open(STATIC_CACHE);
  await cache.put(request, response.clone());
  const keys = await cache.keys();
  if (keys.length > MAX_STATIC_ENTRIES) {
    await Promise.all(
      keys
        .slice(0, keys.length - MAX_STATIC_ENTRIES)
        .map((key) => cache.delete(key)),
    );
  }
}

async function handleStaticRequest(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) {
    log.log("catch hit handleStaticRequest -------------");
    return cached;
  }
  const response = await fetch(request);
  await cacheStaticResponse(request, response);
  return response;
}

async function handleNavigation(request) {
  // const url = new URL(request.url);
  // const pathname = normalizePath(url.pathname);
  // const isAppShell = APP_SHELL_PATHS.has(pathname);
  // log.log('{is catch hit}} :>> ', {isAppShell, pathname, url, request});
  // try {
  //   const response = await fetch(request);
  //   // Only the generic dashboard shell is cached. Product/API data is loaded client-side
  //   // after authentication and is never written to Cache Storage.
  //   const cacheControl = response.headers.get("cache-control") || "";
  //   const vary = response.headers.get("vary") || "";
  //   const safeGenericShell = !request.headers.has("authorization")
  //     && response.ok
  //     && response.type === "basic"
  //     && !response.headers.has("set-cookie")
  //     && !/no-store/i.test(cacheControl)
  //     && vary !== "*"
  //     && (response.headers.get("content-type") || "").includes("text/html");
  //   if (isAppShell && safeGenericShell) {
  //     const cache = await caches.open(SHELL_CACHE);
  //     await cache.put(request, response.clone());
  //   }
  //   return response;
  // } catch {
  //   log.log("loading from catch");
  //   if (isAppShell) {
  //     const shell = await caches.open(SHELL_CACHE);
  //     const cached = await shell.match(request);
  //     if (cached) return cached;
  //   }
  //   const staticCache = await caches.open(STATIC_CACHE);
  //   return (await staticCache.match(OFFLINE_URL)) || new Response("You are offline.", {
  //     status: 503,
  //     headers: { "Content-Type": "text/plain; charset=utf-8" },
  //   });
  // }
  const url = new URL(request.url);
  const pathname = normalizePath(url.pathname);
  const isAppShell =
    APP_SHELL_PATHS.has(pathname) ||
    APP_SHELL_PATHS.has(normalizeRoutePath(url.pathname));

  // When explicitly offline, serve the cached shell immediately for fast SPA-like transitions
  if (!self.navigator.onLine && isAppShell) {
    const cached = await matchOfflineShell(request);
    if (cached) {
      log.log("catch hit  handleNavigation -------------", url.href);
      return cached;
    }
  }
  log.log("catch not match  handleNavigation -------------", url.href);

  try {
    const response = await fetch(request);
    const cacheControl = response.headers.get("cache-control") || "";
    const vary = response.headers.get("vary") || "";
    const safeGenericShell =
      !request.headers.has("authorization") &&
      response.ok &&
      response.type === "basic" &&
      !response.headers.has("set-cookie") &&
      !/no-store/i.test(cacheControl) &&
      vary !== "*" &&
      (response.headers.get("content-type") || "").includes("text/html");

    if (isAppShell && safeGenericShell) {
      const shell = await caches.open(SHELL_CACHE);
      await shell.put(
        new Request(`${self.location.origin}${pathname}`),
        response.clone(),
      );
    }
    return response;
  } catch {
    if (isAppShell) {
      const cached = await matchOfflineShell(request);
      if (cached) return cached;
    }
    const staticCache = await caches.open(STATIC_CACHE);
    return (
      (await staticCache.match(OFFLINE_URL)) ||
      new Response("You are offline.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      })
    );
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  log.log("catch mach test ------url, mode-------", url.href, request.mode);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    log.log("catch mach handleNavigation -------------", url.href);
    event.respondWith(handleNavigation(request));
    return;
  }

  if (isSafeStaticRequest(request, url)) {
    log.log("catch mach handleStaticRequest -------------", url.href);
    event.respondWith(handleStaticRequest(request).catch(() => fetch(request)));
  }
});

async function requestApplicationSync() {
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  if (windows.length === 0)
    throw new Error(
      "No application window is available for authenticated synchronization.",
    );

  const focused = windows.find((client) => client.focused) || windows[0];
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingSyncAcks.delete(requestId);
      reject(
        new Error(
          "The application did not respond to the background sync request.",
        ),
      );
    }, 60_000);
    pendingSyncAcks.set(requestId, { resolve, reject, timeout });
    focused.postMessage({ type: "PWA_BACKGROUND_SYNC_REQUEST", requestId });
  });
}

self.addEventListener("sync", (event) => {
  if (event.tag === BACKGROUND_SYNC_TAG) {
    event.waitUntil(requestApplicationSync());
  }
});

// FCM background messages are handled by the script imported above.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const supplied =
    event.notification &&
    event.notification.data &&
    event.notification.data.destinationUrl;
  let destination = "/notifications";
  if (typeof supplied === "string") {
    try {
      const parsed = new URL(supplied, self.location.origin);
      const allowedPath =
        parsed.pathname === "/notifications" ||
        parsed.pathname === "/dashboard" ||
        parsed.pathname.startsWith("/products/");
      if (parsed.origin === self.location.origin && allowedPath)
        destination = parsed.pathname + parsed.search + parsed.hash;
    } catch {
      /* retain the safe default */
    }
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.navigate(destination);
          return client.focus();
        }
      }
      return self.clients.openWindow(destination);
    })(),
  );
});
