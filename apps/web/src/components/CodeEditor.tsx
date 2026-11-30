import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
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
  onChange: (value: string) => void;
  onFileDrop?: (file: File) => void;
}

function lineOffset(text: string, line: number, column: number) {
  const lines = text.split("\n");
  return lines.slice(0, Math.max(0, line - 1)).reduce((total, current) => total + current.length + 1, 0) + Math.max(0, column - 1);
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor({ id, label, value, placeholder, diagnostics = [], onChange, onFileDrop }, ref) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const lines = useMemo(() => Math.max(1, value.split("\n").length), [value]);
  const markers = useMemo(() => diagnostics.filter((diagnostic) => diagnostic.range), [diagnostics]);

  useImperativeHandle(ref, () => ({
    focusRange(line, column = 1) {
      const textarea = textareaRef.current;
      if (!textarea) return;
      const offset = lineOffset(value, line, column);
      textarea.focus();
      textarea.setSelectionRange(offset, offset);
      const lineHeight = 20;
      textarea.scrollTop = Math.max(0, (line - 2) * lineHeight);
    },
  }), [value]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.max(220, textarea.scrollHeight)}px`;
  }, [value]);

  return (
    <div className="border border-border bg-bg">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <label className="text-[12px] font-medium text-text" htmlFor={id}>{label}</label>
        <span className="font-mono text-[10px] uppercase tracking-wider text-text-3">{lines} lines</span>
      </div>
      <div className="relative flex max-h-[340px] overflow-hidden">
        <div aria-hidden="true" className="relative w-11 shrink-0 select-none border-r border-border bg-surface px-2 text-right font-mono text-[11px] leading-5 text-text-3" style={{ transform: `translateY(-${scrollTop}px)` }}>
          {Array.from({ length: lines }, (_, index) => {
            const line = index + 1;
            const marker = markers.find((item) => item.range?.start.line === line);
            return <div className="relative h-5" key={line}><span>{line}</span>{marker && <span className={`absolute right-[-8px] top-[7px] h-1.5 w-1.5 rounded-full ${marker.severity === "error" ? "bg-ghost" : marker.severity === "warning" ? "bg-warn" : "bg-accent"}`} />}</div>;
          })}
        </div>
        <textarea
          aria-label={label}
          className="min-h-[220px] flex-1 resize-none overflow-auto bg-transparent p-2.5 font-mono text-[12px] leading-5 text-text outline-none placeholder:text-text-3"
          id={id}
          onChange={(event) => onChange(event.target.value)}
          onDragOver={(event) => { if (onFileDrop) event.preventDefault(); }}
          onDrop={(event) => { if (!onFileDrop) return; event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) onFileDrop(file); }}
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
