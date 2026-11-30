import type { RefObject } from "react";
import type { Diagnostic, IR } from "@hauntproof/engine";
import { CodeEditor, type CodeEditorHandle } from "../../editor/CodeEditor";
import { DiagnosticsList } from "../../components/DiagnosticsList";
import { FileImporter } from "../../components/FileImporter";
import { PaneHeader } from "../../components/PaneHeader";
import type { GutterMarker } from "../../editor/markers";

interface SourcesPaneProps {
  yaml: string;
  spec: string;
  layoutText: string | null;
  ir: IR;
  yamlMarkers: GutterMarker[];
  specDiagnostics: Diagnostic[];
  specMarkers: GutterMarker[];
  specIsMock: boolean;
  importAlert: string | null;
  /** Text describing the last local save, or empty before any save. */
  saveNotice: string;
  yamlEditorRef: RefObject<CodeEditorHandle | null>;
  specEditorRef: RefObject<CodeEditorHandle | null>;
  onYamlChange: (text: string) => void;
  onSpecChange: (text: string) => void;
  onImportText: (text: string) => void;
  onImportFile: (file: File) => void;
  onImportAlert: (message: string | null) => void;
  onClearLocalData: () => void;
}

export function SourcesPane(props: SourcesPaneProps) {
  const { yamlEditorRef, specEditorRef } = props;
  return (
    <>
      <PaneHeader meta="automations · house spec" title="Sources" />
      <div className="flex flex-col gap-4 p-4">
        <div>
          <CodeEditor
            id="automations-yaml"
            label="automations.yaml"
            markers={props.yamlMarkers}
            onChange={props.onYamlChange}
            onFileDrop={props.onImportFile}
            placeholder="Paste your automations.yaml here…"
            ref={yamlEditorRef}
            value={props.yaml}
          />
          <div className="mt-2"><FileImporter onAlert={props.onImportAlert} onText={props.onImportText} /></div>
          {props.importAlert && <p className="mt-2 text-[12px] text-ghost" role="alert">{props.importAlert}</p>}
        </div>
        <div>
          <CodeEditor
            heightClass="h-[132px]"
            id="house-spec"
            label="house.ears"
            markers={props.specMarkers}
            onChange={props.onSpecChange}
            placeholder="THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 3 TIMES IN 10 minutes."
            ref={specEditorRef}
            value={props.spec}
          />
          {!props.spec.trim() && (
            <p className="mt-2 text-[12px] leading-5 text-text-2">
              No house rules yet. Without them we can only listen for poltergeists (flapping devices).{" "}
              <button className="text-accent underline underline-offset-2" onClick={() => specEditorRef.current?.focusRange(1)} type="button">Add a rule →</button>
            </p>
          )}
        </div>
        <DiagnosticsList diagnostics={props.ir.diagnostics} onSelect={(line, column) => yamlEditorRef.current?.focusRange(line, column)} source={props.yaml} title="Automations" />
        <DiagnosticsList
          diagnostics={props.specDiagnostics}
          emptyText="Nothing to report for the house spec."
          isMock={props.specIsMock}
          onSelect={(line, column) => specEditorRef.current?.focusRange(line, column)}
          source={props.spec}
          title="House spec"
        />
        <details className="rounded-control border border-border bg-bg">
          <summary className="cursor-pointer px-3 py-2 font-mono text-[12px] text-text">layout.json <span className="font-sans text-text-2">(read-only)</span></summary>
          {props.layoutText
            ? <pre className="max-h-[200px] overflow-auto border-t border-border px-3 py-2 font-mono text-[12px] leading-5 text-text-2">{props.layoutText}</pre>
            : <p className="border-t border-border px-3 py-2 text-[12px] text-text-2">No layout loaded</p>}
        </details>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <p aria-live="polite" className="text-[12px] text-text-2">{props.saveNotice}</p>
          <button className="btn btn-ghost btn-sm" onClick={props.onClearLocalData} type="button">Clear local data</button>
        </div>
      </div>
    </>
  );
}
