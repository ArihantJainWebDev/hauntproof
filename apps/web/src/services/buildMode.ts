/**
 * Vite replaces `import.meta.env.MODE` with a string literal at build time, so
 * branches guarded by this constant are removed from the production bundle.
 * `MODE` is used rather than `PROD`: `vite build --mode test` also sets `PROD`,
 * and the test-mode build must keep the mocks for the e2e suite.
 */
export const BUILD_MODE: string = import.meta.env.MODE;
export const IS_PRODUCTION_BUILD = import.meta.env.MODE === "production";
