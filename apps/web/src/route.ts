export type Route =
  | { screen: "landing" }
  | { screen: "investigate"; sample: string | null; share: string | null };

/** Hash routing (Decision 4): `#/`, `#/investigate`, optional `?sample=<id>` or `?share=<payload>`. */
export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#/, "").split("?", 2);
  if (path !== "/investigate") return { screen: "landing" };
  const params = new URLSearchParams(query);
  return { screen: "investigate", sample: params.get("sample"), share: params.get("share") };
}

export const INVESTIGATE_HASH = "#/investigate";
