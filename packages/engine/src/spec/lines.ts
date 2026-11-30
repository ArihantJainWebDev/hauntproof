/**
 * Line splitting and Sentence extraction for Spec_Text (Req 1.5, 1.7).
 *
 * A Line is one line of Spec_Text, separated by `\n`, `\r\n` or `\r`.
 * A Comment runs from the first `#` to the end of its Line (P0 has no
 * quoted values, so every `#` starts a Comment).
 * A Sentence is the Line with its Comment removed, leading and trailing
 * whitespace trimmed, one optional trailing `.` dropped, and trailing
 * whitespace trimmed again, so a Sentence never starts or ends with
 * whitespace. A Line whose Sentence is empty is blank.
 *
 * Columns are 1-based and count UTF-16 code units (Req 2.1).
 */

/** One Line of Spec_Text, without its line terminator. */
export interface Line {
  /** 1-based line number. */
  readonly lineNo: number;
  /** Raw Line text, terminator excluded. */
  readonly text: string;
}

/** A non-blank Line's Sentence and where it starts. */
export interface SentenceLine {
  readonly blank: false;
  readonly lineNo: number;
  /** Sentence text (Comment, outer whitespace and one trailing `.` removed). */
  readonly text: string;
  /** 1-based column of the Sentence's first character within the Line. */
  readonly col: number;
}

/** A Line whose Sentence is empty. */
export interface BlankLine {
  readonly blank: true;
  readonly lineNo: number;
}

export type LineSentence = SentenceLine | BlankLine;

/** Split Spec_Text into Lines on `\n`, `\r\n` and `\r`. */
export function splitLines(text: string): Line[] {
  const parts = text.split(/\r\n|\r|\n/);
  return parts.map((part, i) => ({ lineNo: i + 1, text: part }));
}

/** Extract the Sentence of a Line, or mark the Line blank. */
export function toSentence(line: Line): LineSentence {
  const hash = line.text.indexOf("#");
  const content = hash === -1 ? line.text : line.text.slice(0, hash);
  const leading = content.length - content.trimStart().length;
  let sentence = content.trim();
  if (sentence.endsWith(".")) {
    // Req 1.7: trim again so `rule .` gives `rule`, never `rule `.
    sentence = sentence.slice(0, -1).trimEnd();
  }
  if (sentence.length === 0) {
    return { blank: true, lineNo: line.lineNo };
  }
  return { blank: false, lineNo: line.lineNo, text: sentence, col: leading + 1 };
}
