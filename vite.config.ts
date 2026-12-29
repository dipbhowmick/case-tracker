import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

// The React app builds into ./public so that the existing Cloudflare Pages
// setup (wrangler pages dev / wrangler pages deploy public) serves the app
// together with the Pages Functions under functions/ — no backend changes.
// Static source assets (console.html, PWA icons) live in ./static and are
// copied into the build output by Vite.
export default defineConfig({
  publicDir: "static",
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["console.html"],
      manifest: {
        name: "CaseTracker",
        short_name: "CaseTracker",
        description:
          "Track consumer commission cases from e-jagriti.gov.in — hearings, history and statuses in one place.",
        start_url: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#4f46e5",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "icons/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^console\.html$/],
        runtimeCaching: [
          {
            // Commission master data is cacheable offline; the backend already
            // caches it for 30 days, this adds an offline fallback.
            urlPattern: /\/api\/commission\/all/,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "commission-all",
              expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 90 },
            },
          },
        ],
      },
    }),
  ],
  server: {
    // `npm run dev` in web/ + `npm run dev` in the project root (wrangler
    // pages dev on :8788) — Vite proxies API calls to the Functions server.
    proxy: { "/api": "http://127.0.0.1:8788" },
  },
  build: {
    outDir: "public",
    emptyOutDir: true,
  },
});