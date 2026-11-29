import type { NextConfig } from "next";
const isTestBuild = process.env.IS_TEST_BUILD === "true";
const nextConfig: NextConfig = {
  /* config options here */
  productionBrowserSourceMaps: isTestBuild, // 👈 Shows original unminified code in DevTools
  typescript: {
    // Allows production builds to complete even if your project has type errors
    ignoreBuildErrors: true,
  },

  // To fix this error, remove cacheComponents: true and partialPrefetching: true from your next.config.ts
  // cacheComponents and partialPrefetching rely on Partial Prerendering (PPR), which requires a running server at request time to stream dynamic content into a static shell. When output: 'export' is enabled, Next.js builds purely static HTML/CSS/JS files with no runtime server, causing the build to throw Invariant: PPR cannot be enabled in export mode
  // cacheComponents: true,
  // partialPrefetching: true,
  reactCompiler: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  output: "export",
  // distDir: ".build", default ./out
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  // allowedDevOrigins: ["192.168.0.110","192.168.0.112" ],
};

export default nextConfig;
