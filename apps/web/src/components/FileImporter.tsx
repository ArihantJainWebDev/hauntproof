import { useRef } from "react";
import { FileUp } from "lucide-react";
import { acceptedExtensions, readFileAsText, rejectionMessage } from "../import/fileGate";

interface FileImporterProps {
  onText: (text: string) => void;
  /** Reports an inline alert (or null to clear it). */
  onAlert: (message: string | null) => void;
}

export function FileImporter({ onText, onAlert }: FileImporterProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const readFile = (file: File) => {
    const result = readFileAsText(file, (text) => {
      onText(text);
      onAlert(null);
    }, onAlert);
    if (!result.ok) onAlert(rejectionMessage(file, result.reason));
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input accept={acceptedExtensions} aria-hidden="true" className="sr-only" data-testid="file-input" onChange={(event) => { const file = event.target.files?.[0]; if (file) readFile(file); event.currentTarget.value = ""; }} ref={inputRef} tabIndex={-1} type="file" />
      <button className="btn btn-secondary btn-sm" onClick={() => inputRef.current?.click()} type="button"><FileUp aria-hidden="true" size={16} strokeWidth={1.5} /> Import file</button>
      <span className="text-[12px] text-text-2">or drop a .yaml file onto the editor</span>
    </div>
  );
}
