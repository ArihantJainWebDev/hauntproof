import path from "node:path";

/**
 * Path of `file` relative to `from`, always with "/" separators, so tests that
 * compare paths behave the same on Windows ("src\services\parser.ts") and POSIX.
 * `impl` defaults to the platform's path module; tests pass `path.win32`.
 */
export function relativePosix(from: string, file: string, impl: typeof path.posix = path): string {
  return impl.relative(from, file).split(impl.sep).join("/");
}
