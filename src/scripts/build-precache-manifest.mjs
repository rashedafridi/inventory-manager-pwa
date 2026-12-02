// scripts/build-precache-manifest.mjs
import fs from "node:fs";
import path from "node:path";

const OUT_DIR = path.resolve("out");
// const OUT_FILE = path.resolve("out/precache-manifest.json");
const SW_PATH = path.resolve("out/sw.js");
const routes = new Set();
const assets = new Set();
// console.log(process.env,"---------------------------build menefast--------------------------------");
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
      continue;
    }

    const rel = "/" + path.relative(OUT_DIR, fullPath).replace(/\\/g, "/");

    if (rel.startsWith("/_next/static/")) {
      if (!rel.endsWith(".map")) assets.add(rel);
      continue;
    } else if (rel.endsWith(".txt") || rel.endsWith(".woff2")){
      assets.add(rel);
    }

    if (rel === "/index.html") {
      routes.add("/");
    } else if (rel.endsWith("/index.html")) {
      const route = rel.slice(0, -"/index.html".length);
      routes.add(route ? `${route}/` : "/");
    } else if (rel.endsWith(".html") && rel !== "/404.html" && rel !== "/offline.html") {
      routes.add(`${rel.slice(0, -".html".length)}/`);
    }
  }
}

walk(OUT_DIR);

const manifest = {
  routes: [...routes],
  assets: [...assets],
};

let swContent = fs.readFileSync(SW_PATH, 'utf8');
// Inject the file list and update cache version with a build timestamp
swContent = swContent
  .replace('"__APP_STATIC_PATHS__"', JSON.stringify([...assets], null,0))
  .replace('"__APP_SHELL_PATHS__"', JSON.stringify([...routes], null))
  .replace('__hash__', `-${Date.now()}`);
fs.writeFileSync(SW_PATH, swContent);

// fs.writeFileSync(OUT_FILE, JSON.stringify(manifest, null, 2));
console.log(`APP_SHELL_PATHS : ${manifest.routes.length} routes, APP_SHELL_PATHS ${manifest.assets.length} static assets`);