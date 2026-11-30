import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from "react";
import { AlertCircle, Info, TriangleAlert } from "lucide-react";
import type { GutterMarker, MarkerSeverity } from "./markers";

export interface CodeEditorHandle {
  /** Moves the caret to a 1-based line and column and focuses the textarea. */
  focusRange: (line: number, column?: number) => void;
}

interface CodeEditorProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  markers?: GutterMarker[];
  heightClass?: string;
  onChange: (value: string) => void;
  onFileDrop?: (file: File) => void;
}

/** 24 px rows so adjacent gutter buttons meet the WCAG 2.5.8 target size. */
const LINE_HEIGHT = 24;

export function lineOffset(text: string, line: number, column: number) {
  const lines = text.split("\n");
  const start = lines.slice(0, Math.max(0, line - 1)).reduce((total, current) => total + current.length + 1, 0);
  const lineLength = lines[line - 1]?.length ?? 0;
  return Math.min(text.length, start + Math.min(lineLength, Math.max(0, column - 1)));
}

const MARKER_ICON: Record<MarkerSeverity, { Icon: typeof Info; colour: string; word: string }> = {
  error: { Icon: AlertCircle, colour: "text-ghost", word: "Error" },
  warning: { Icon: TriangleAlert, colour: "text-warn", word: "Warning" },
  info: { Icon: Info, colour: "text-accent", word: "Info" },
};

/** Accessible label for a gutter marker button (one button per marked line). */
export function markerLineLabel(line: number, markers: GutterMarker[]) {
  return `Line ${line}: ${markers.map((m) => `${MARKER_ICON[m.severity].word}${m.mock ? " (mock)" : ""}: ${m.label}`).join(". ")}`;
}

/**
 * Plain textarea with a scroll-synced line gutter (P0-Lite editor). Lines with
 * markers get a focusable button whose label lists every marker on that line.
 * Text is never interpreted as HTML.
 */
export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor({ id, label, value, placeholder, markers = [], heightClass = "h-[280px]", onChange, onFileDrop }, ref) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [dragging, setDragging] = useState(false);
  const lines = useMemo(() => Math.max(1, value.split("\n").length), [value]);
  const markersByLine = useMemo(() => {
    const map = new Map<number, GutterMarker[]>();
    for (const marker of markers) map.set(marker.line, [...(map.get(marker.line) ?? []), marker]);
    return map;
  }, [markers]);
  const problems = markers.filter((marker) => marker.severity !== "info").length;

  const scrollToLine = (line: number) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const top = (line - 1) * LINE_HEIGHT;
    if (top < textarea.scrollTop || top > textarea.scrollTop + textarea.clientHeight - LINE_HEIGHT * 2) {
      textarea.scrollTop = Math.max(0, (line - 3) * LINE_HEIGHT);
      setScrollTop(textarea.scrollTop);
    }
  };

  const focusRange = (line: number, column = 1) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const offset = lineOffset(value, line, column);
    textarea.focus();
    textarea.setSelectionRange(offset, offset);
    scrollToLine(line);
  };

  useImperativeHandle(ref, () => ({ focusRange }));

  return (
    <div className={`overflow-hidden rounded-control border bg-bg transition-colors duration-[120ms] focus-within:border-text-2 ${dragging ? "border-accent" : "border-border"}`}>
      <div className="flex h-9 items-center justify-between gap-2 border-b border-border px-3">
        <label className="font-mono text-[12px] text-text" htmlFor={id}>{label}</label>
        <span className="flex items-center gap-2 text-[12px] tabular-nums text-text-2">
          {problems > 0 && <span className="text-warn">{problems} notice{problems === 1 ? "" : "s"}</span>}
          <span>{lines} line{lines === 1 ? "" : "s"}</span>
        </span>
      </div>
      {/* The browser may scroll this clipped box to reveal a focused marker; keep it pinned. */}
      <div className={`relative flex overflow-hidden ${heightClass}`} onScroll={(event) => { event.currentTarget.scrollTop = 0; }}>
        <div className="w-14 shrink-0 select-none border-r border-border bg-surface pt-2.5 font-mono text-[11px] leading-6 text-text-2" data-testid={`${id}-gutter`} style={{ transform: `translateY(-${scrollTop}px)` }}>
          {Array.from({ length: lines }, (_, index) => {
            const line = index + 1;
            const lineMarkers = markersByLine.get(line);
            if (!lineMarkers) return <div aria-hidden="true" className="h-6 pr-2 text-right" key={line}>{line}</div>;
            const { Icon, colour } = MARKER_ICON[lineMarkers[0].severity];
            const text = markerLineLabel(line, lineMarkers);
            return (
              <button
                aria-label={text}
                className="flex h-6 w-full items-center justify-between rounded-[3px] pl-1 pr-2 text-text hover:bg-surface-2"
                data-marker-line={line}
                key={line}
                onClick={() => focusRange(line)}
                onFocus={() => scrollToLine(line)}
                title={text}
                type="button"
              >
                <Icon aria-hidden="true" className={colour} size={16} strokeWidth={1.5} />
                <span aria-hidden="true">{line}</span>
              </button>
            );
          })}
        </div>
        <textarea
          className="h-full flex-1 resize-none overflow-auto bg-transparent px-3 py-2.5 font-mono text-[13px] leading-6 text-text outline-none placeholder:text-text-2"
          id={id}
          onChange={(event) => onChange(event.target.value)}
          onDragLeave={() => setDragging(false)}
          onDragOver={(event) => { if (!onFileDrop) return; event.preventDefault(); setDragging(true); }}
          onDrop={(event) => {
            setDragging(false);
            if (!onFileDrop) return;
            event.preventDefault();
            const file = event.dataTransfer.files[0];
            if (file) onFileDrop(file);
          }}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          placeholder={placeholder}
          ref={textareaRef}
          spellCheck={false}
          value={value}
          wrap="off"
        />
      </div>
    </div>
  );
});
