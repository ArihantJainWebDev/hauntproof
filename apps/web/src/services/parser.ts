import { parseAutomations } from "@hauntproof/engine";
import type { ParserService } from "./types";

export const parserService: ParserService = {
  parse: parseAutomations,
};
