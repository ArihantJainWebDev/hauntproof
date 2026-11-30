/**
 * Comment and literal stripper for static source scans of src/env/ (task 3.6).
 * Copied unchanged from test/sim/purity.test.ts, which does not export it; the
 * simulator's test is left as it is.
 */

/**
 * Replaces comments and the contents of string, template and regex literals with
 * spaces, keeping newlines so line numbers still match the source. Code inside
 * template `${ … }` expressions is kept and scanned.
 *
 * Limits (a lexer, not a parser):
 * - A `/` starts a regex literal only when the previous non-space code character is
 *   one of `( , = : [ ! & | ? { } ; + - * % < > ~ ^` or there is none. A regex after a
 *   keyword such as `return /x/` is read as division, so a quote or `//` inside such
 *   a regex could make the rest of the line be misread.
 * - JSX text is not understood (the sim sources are plain .ts).
 * - An unterminated string ends at the newline; an unterminated block comment or
 *   template runs to the end of the file.
 */
export function stripComments(src: string): string {
  const out: string[] = [];
  const blank = (ch: string) => (ch === "\n" ? "\n" : " ");
  const REGEX_PREV = new Set("(,=:[!&|?{};+-*%<>~^".split(""));
  const templateBraces: number[] = [];
  let mode: "code" | "template" = "code";
  let prev = "";
  let i = 0;
  const n = src.length;

  while (i < n) {
    const c = src[i];
    const d = src[i + 1];

    if (mode === "template") {
      if (c === "\\" && i + 1 < n) {
        out.push(" ", blank(d));
        i += 2;
      } else if (c === "`") {
        out.push("`");
        mode = "code";
        prev = "`";
        i++;
      } else if (c === "$" && d === "{") {
        out.push("${");
        templateBraces.push(0);
        mode = "code";
        prev = "{";
        i += 2;
      } else {
        out.push(blank(c));
        i++;
      }
      continue;
    }

    if (c === "/" && d === "/") {
      while (i < n && src[i] !== "\n") {
        out.push(" ");
        i++;
      }
      continue;
    }
    if (c === "/" && d === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      for (; i < stop; i++) out.push(blank(src[i]));
      continue;
    }
    if (c === "'" || c === '"') {
      out.push(c);
      i++;
      while (i < n && src[i] !== c && src[i] !== "\n") {
        if (src[i] === "\\" && i + 1 < n) {
          out.push(" ", blank(src[i + 1]));
          i += 2;
        } else {
          out.push(" ");
          i++;
        }
      }
      if (i < n && src[i] === c) {
        out.push(c);
        i++;
      }
      prev = c;
      continue;
    }
    if (c === "`") {
      out.push("`");
      mode = "template";
      i++;
      continue;
    }
    if (c === "/" && (prev === "" || REGEX_PREV.has(prev))) {
      out.push("/");
      i++;
      let inClass = false;
      while (i < n && src[i] !== "\n") {
        const r = src[i];
        if (r === "\\" && i + 1 < n) {
          out.push(" ", blank(src[i + 1]));
          i += 2;
          continue;
        }
        if (r === "[") inClass = true;
        else if (r === "]") inClass = false;
        else if (r === "/" && !inClass) break;
        out.push(" ");
        i++;
      }
      if (i < n && src[i] === "/") {
        out.push("/");
        i++;
      }
      prev = "/";
      continue;
    }
    if (templateBraces.length > 0) {
      const top = templateBraces.length - 1;
      if (c === "{") templateBraces[top]++;
      else if (c === "}") {
        if (templateBraces[top] === 0) {
          templateBraces.pop();
          out.push("}");
          mode = "template";
          i++;
          continue;
        }
        templateBraces[top]--;
      }
    }
    out.push(c);
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out.join("");
}
