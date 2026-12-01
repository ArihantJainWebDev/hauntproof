import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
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
  // The engine runs in a same-origin module worker (src/worker/engine.worker.ts).
  "worker-src 'self'",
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

/**
 * Sonner injects its stylesheet from JavaScript as an inline <style>, which
 * `style-src 'self'` blocks (and logs a CSP error). This removes that one call;
 * the structural rules ship as src/styles/toast.css. The build fails if the
 * call is not found exactly once, so a Sonner upgrade cannot silently bring it
 * back or break toasts.
 */
export function stripSonnerStyleInjection(): Plugin {
  const CALL = /__insertCSS\("(?:[^"\\]|\\.)*"\);?/g;
  return {
    name: "hauntproof-strip-sonner-style-injection",
    enforce: "pre",
    transform(code, id) {
      if (!/[\\/]sonner[\\/]dist[\\/]index\.m?js$/.test(id)) return null;
      const calls = code.match(CALL) ?? [];
      if (calls.length !== 1) this.error(`expected one __insertCSS call in ${id}, found ${calls.length}`);
      return { code: code.replace(CALL, ""), map: null };
    },
  };
}

/** Self-hosted fonts ship with their SIL Open Font License files, as OFL 1.1 requires. */
const FONT_PACKAGES = ["@fontsource/inter", "@fontsource/instrument-serif", "@fontsource/jetbrains-mono"];

function fontLicences(): Plugin {
  const require = createRequire(import.meta.url);
  return {
    name: "hauntproof-font-licences",
    apply: "build",
    generateBundle() {
      for (const name of FONT_PACKAGES) {
        const licence = require.resolve(`${name}/LICENSE`);
        this.emitFile({ type: "asset", fileName: `licenses/${name.replace("@fontsource/", "")}-OFL.txt`, source: readFileSync(licence, "utf8") });
      }
    },
  };
}

/**
 * Public path of the deployed site. GitHub Pages serves a project site under
 * `/<repo>/`, so the deploy workflow sets HP_BASE=/hauntproof/. Routing is
 * hash-based, so only asset URLs depend on it.
 */
const BASE = process.env.HP_BASE ?? "/";
if (!/^\/([A-Za-z0-9._-]+\/)*$/.test(BASE)) throw new Error(`HP_BASE must be an absolute path ending in "/", got ${JSON.stringify(BASE)}`);
export default defineConfig({
  base: BASE,
  plugins: [stripSonnerStyleInjection(), react(), tailwindcss(), productionCsp(), fontLicences()],
  server: {
    port: 5173,
  },
  build: {
    target: "es2022",
    // Emit every asset as a same-origin file. Inlined data: fonts would be
    // blocked by `font-src 'self'`.
    assetsInlineLimit: 0,
  },
  // The engine worker is an ES module (`new Worker(url, { type: "module" })`).
  worker: {
    format: "es",
  },
});
