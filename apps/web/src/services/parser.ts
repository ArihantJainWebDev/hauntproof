import { parseAutomations } from "@hauntproof/engine";
import type { IR } from "@hauntproof/engine";

export interface ParserService {
  parse(text: string): IR;
}

export const parserService: ParserService = {
  parse: parseAutomations,
};

export function useDebouncedParser(text: string, onParsed: (ir: IR) => void, delayMs = 300) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  timer = setTimeout(() => onParsed(parserService.parse(text)), delayMs);
  return () => {
    if (timer !== undefined) clearTimeout(timer);
  };
}
