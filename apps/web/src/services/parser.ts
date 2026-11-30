import { parseAutomations } from "@hauntproof/engine";
import type { IR } from "@hauntproof/engine";

export interface ParserService {
  parse(text: string): IR;
}

export const parserService: ParserService = {
  parse: parseAutomations,
};
