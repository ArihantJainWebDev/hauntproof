import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { Diagnostic } from "@hauntproof/engine";

export interface CodeEditorHandle {
  focusRange: (line: number, column?: number) => void;
}

interface CodeEditorProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  diagnostics?: Diagnostic[];
  heightClass?: string;
  onChange: (value: string) => void;
  onFileDrop?: (file: File) => void;
}

const LINE_HEIGHT = 20;

function lineOffset(text: string, line: number, column: number) {
  const lines = text.split("\n");
  return lines.slice(0, Math.max(0, line - 1)).reduce((total, current) => total + current.length + 1, 0) + Math.max(0, column - 1);
}

const MARKER_COLOUR: Record<Diagnostic["severity"], string> = { error: "bg-ghost", warning: "bg-warn", info: "bg-accent" };

/** Plain textarea with a scroll-synced line gutter (P0-Lite editor). Text is never interpreted as HTML. */
export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor({ id, label, value, placeholder, diagnostics = [], heightClass = "h-[280px]", onChange, onFileDrop }, ref) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [dragging, setDragging] = useState(false);
  const lines = useMemo(() => Math.max(1, value.split("\n").length), [value]);
  const markerByLine = useMemo(() => {
    const map = new Map<number, Diagnostic>();
    for (const diagnostic of diagnostics) {
      const line = diagnostic.range?.start.line;
      if (line && (!map.has(line) || diagnostic.severity === "error")) map.set(line, diagnostic);
    }
    return map;
  }, [diagnostics]);
  const problems = diagnostics.filter((diagnostic) => diagnostic.severity !== "info").length;

  useImperativeHandle(ref, () => ({
    focusRange(line, column = 1) {
      const textarea = textareaRef.current;
      if (!textarea) return;
      const offset = lineOffset(value, line, column);
      textarea.focus();
      textarea.setSelectionRange(offset, offset);
      textarea.scrollTop = Math.max(0, (line - 3) * LINE_HEIGHT);
    },
  }), [value]);

  return (
    <div className={`overflow-hidden rounded-control border bg-bg transition-colors duration-[120ms] focus-within:border-text-3 ${dragging ? "border-accent" : "border-border"}`}>
      <div className="flex h-9 items-center justify-between gap-2 border-b border-border px-3">
        <label className="font-mono text-[12px] text-text" htmlFor={id}>{label}</label>
        <span className="flex items-center gap-2 text-[11px] tabular-nums text-text-3">
          {problems > 0 && <span className="text-warn">{problems} notice{problems === 1 ? "" : "s"}</span>}
          <span>{lines} line{lines === 1 ? "" : "s"}</span>
        </span>
      </div>
      <div className={`relative flex overflow-hidden ${heightClass}`}>
        <div aria-hidden="true" className="w-11 shrink-0 select-none border-r border-border bg-surface pr-2 pt-2.5 text-right font-mono text-[11px] leading-5 text-text-3" style={{ transform: `translateY(-${scrollTop}px)` }}>
          {Array.from({ length: lines }, (_, index) => {
            const line = index + 1;
            const marker = markerByLine.get(line);
            return (
              <div className={`relative h-5 ${marker ? "text-text" : ""}`} key={line} title={marker?.message}>
                {marker && <span className={`absolute left-1.5 top-[7px] h-1.5 w-1.5 rounded-full ${MARKER_COLOUR[marker.severity]}`} />}
                {line}
              </div>
            );
          })}
        </div>
        <textarea
          className="h-full flex-1 resize-none overflow-auto bg-transparent px-3 py-2.5 font-mono text-[12px] leading-5 text-text outline-none placeholder:text-text-3"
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
