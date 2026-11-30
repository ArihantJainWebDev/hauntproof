import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Strict CSP for the shipped bundle only. The dev server injects CSS as inline
 * <style> tags and React Refresh as an inline script, which `style-src 'self'`
 * and `script-src 'self'` would block, so the policy is added at build time.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

function productionCsp(): Plugin {
  return {
    name: "hauntproof-production-csp",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: CONTENT_SECURITY_POLICY },
          injectTo: "head-prepend",
        },
      ];
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), productionCsp()],
  server: {
    port: 5173,
  },
  build: {
    target: "es2022",
    // Emit every asset as a same-origin file. Inlined data: fonts would be
    // blocked by `font-src 'self'`.
    assetsInlineLimit: 0,
  },
});
