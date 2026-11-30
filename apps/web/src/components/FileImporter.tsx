import { useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { FILE_SIZE_CAP, acceptedExtensions, readFileAsText, shouldReadFile } from "../import/fileGate";

interface FileImporterProps {
  onText: (text: string) => void;
}

export function FileImporter({ onText }: FileImporterProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [alert, setAlert] = useState<string | null>(null);

  const readFile = (file: File) => {
    const gate = shouldReadFile(file.name, file.size);
    if (!gate.ok) {
      setAlert(gate.reason === "extension"
        ? `${file.name} is not a supported file. Choose .yaml, .yml or .txt.`
        : `${file.name} is ${file.size.toLocaleString()} bytes. The limit is ${FILE_SIZE_CAP.toLocaleString()} bytes.`);
      return;
    }
    const result = readFileAsText(file, (text) => {
      onText(text);
      setAlert(null);
    }, setAlert);
    if (!result.ok) {
      setAlert(result.reason === "extension"
        ? `${file.name} is not a supported file. Choose .yaml, .yml or .txt.`
        : `${file.name} is ${file.size.toLocaleString()} bytes. The limit is ${FILE_SIZE_CAP.toLocaleString()} bytes.`);
    }
  };

  return <div className="flex flex-wrap items-center gap-2">
    <input accept={acceptedExtensions} className="sr-only" onChange={(event) => { const file = event.target.files?.[0]; if (file) readFile(file); event.currentTarget.value = ""; }} ref={inputRef} type="file" />
    <button className="button-quiet" onClick={() => inputRef.current?.click()} type="button"><FileUp size={14} strokeWidth={1.5} /> Import YAML</button>
    <span className="text-[10px] text-text-3">or drop a file into the editor</span>
    {alert && <p aria-live="polite" className="basis-full text-[11px] text-ghost" role="alert">{alert}</p>}
  </div>;
}
