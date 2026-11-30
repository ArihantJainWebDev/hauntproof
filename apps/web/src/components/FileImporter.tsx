import { useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { acceptedExtensions, readFileAsText, rejectionMessage } from "../import/fileGate";

interface FileImporterProps {
  onText: (text: string) => void;
}

export function FileImporter({ onText }: FileImporterProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [alert, setAlert] = useState<string | null>(null);

  const readFile = (file: File) => {
    const result = readFileAsText(file, (text) => {
      onText(text);
      setAlert(null);
    }, setAlert);
    if (!result.ok) setAlert(rejectionMessage(file, result.reason));
  };

  return <div className="flex flex-wrap items-center gap-2">
    <input accept={acceptedExtensions} className="sr-only" onChange={(event) => { const file = event.target.files?.[0]; if (file) readFile(file); event.currentTarget.value = ""; }} ref={inputRef} type="file" />
    <button className="btn btn-secondary btn-sm" onClick={() => inputRef.current?.click()} type="button"><FileUp aria-hidden="true" size={14} strokeWidth={1.5} /> Import file</button>
    <span className="text-[12px] text-text-3">or drop .yaml onto the editor</span>
    {alert && <p aria-live="polite" className="basis-full text-[12px] text-ghost" role="alert">{alert}</p>}
  </div>;
}
