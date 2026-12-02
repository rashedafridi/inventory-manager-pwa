import fs from "node:fs";
import swc from "next/dist/build/swc/index.js";


const isProd = process.argv.includes("--prod");
let swCode = fs.readFileSync("src/service-worker/sw.ts", "utf8");
let fmswCode = fs.readFileSync("src/service-worker/firebase-messaging-sw.ts", "utf8");

// 1. Replace process.env.NEXT_PUBLIC_* with values from .env.local
// console.log(process.env,"---------------------------build servise worker--------------------------------");
for (const [key, value] of Object.entries(process.env)) {
  if (key.startsWith("NEXT_PUBLIC_")) {
    swCode = swCode.replaceAll(`process.env.${key}`, JSON.stringify(value));
    fmswCode = fmswCode.replaceAll(`process.env.${key}`, JSON.stringify(value));
  }
}

// 2. Load Next.js SWC native bindings first
await swc.loadBindings();

// 3. Compile TypeScript -> JavaScript and minify
const [sw, fmsw] = await Promise.all([
  swc.transform(swCode, {
    filename: "sw.ts",
    jsc: {
      parser: { syntax: "typescript" },
      target: "es2022",
    },
    minify: isProd,
    sourceMaps: !isProd ? "inline" : false,
  }),
  swc.transform(fmswCode, {
    filename: "firebase-messaging-sw.ts",
    jsc: {
      parser: { syntax: "typescript" },
      target: "es2022",
    },
    minify: isProd,
    sourceMaps: !isProd ? "inline" : false,
  }),
]);
// const result = await swc.transform(swCode, {
//   filename: "sw.ts",
//   jsc: {
//     parser: { syntax: "typescript" },
//     target: "es2022",
//   },
//   minify: isProd,
//   sourceMaps: !isProd ? "inline" : false,
// });

fs.writeFileSync("public/sw.js", sw.code);
console.log(`✅ Built public/sw.js (${isProd ? "minified" : "debug"})`);

fs.writeFileSync("public/firebase-messaging-sw.js", fmsw.code);
console.log(`✅ Built public/firebase-messaging-sw.js (${isProd ? "minified" : "debug"})`);
