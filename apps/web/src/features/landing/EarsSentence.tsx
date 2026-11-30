import type { GhostClass } from "@hauntproof/engine";

const TOKEN = /(THE HOUSE SHALL NOT|SHALL|WHILE|WHEN|WITHIN|FLIP MORE THAN|TIMES IN|\bIS\b|[a-z_]+\.[a-z0-9_]+)/g;
const KEYWORDS = new Set(["THE HOUSE SHALL NOT", "SHALL", "WHILE", "WHEN", "WITHIN", "FLIP MORE THAN", "TIMES IN", "IS"]);

export function EarsSentence({ sentence }: { sentence: string }) {
  return (
    <span className="font-mono text-[12px] leading-6">
      {sentence.split(TOKEN).map((part, index) => {
        if (!part) return null;
        if (KEYWORDS.has(part)) return <span className="font-medium text-accent" key={index}>{part}</span>;
        if (/^[a-z_]+\.[a-z0-9_]+$/.test(part)) return <span className="text-text" key={index}>{part}</span>;
        return <span className="text-text-2" key={index}>{part}</span>;
      })}
    </span>
  );
}

/** Which monitor kind, and so which ghost class, a house-spec sentence produces. */
export function ghostClassFor(sentence: string): GhostClass {
  if (/FLIP MORE THAN/.test(sentence)) return "poltergeist";
  if (/^\s*WHILE\b/.test(sentence)) return "phantom";
  return "unmet_response";
}
