import { useState } from "react";
import type { InvestigationResult } from "@hauntproof/engine";
import { Download, Link } from "lucide-react";
import { toast } from "../../components/Toaster";
import type { AnnotationMap } from "../../services/types";
import { JSON_FILENAME, MARKDOWN_FILENAME, buildReport, downloadText, reportJson, reportMarkdown } from "./exportReport";
import { SHARE_MAX_CHARS, encodeShare, shareUrl } from "./sharePayload";

interface ExportPanelProps {
  result: InvestigationResult | null;
  isMock: boolean;
  workspace: { yaml: string; spec: string; sample: string | null };
  /** The engine's step explanations (M6), included in both reports. */
  annotations?: AnnotationMap;
}

type ShareState =
  | { status: "idle" }
  | { status: "ready"; url: string; copied: "yes" | "no" | "pending" }
  | { status: "too_large"; size: number };

/** Markdown and JSON downloads of the latest result, and a local share link for the workspace. */
export function ExportPanel({ result, isMock, workspace, annotations }: ExportPanelProps) {
  const [share, setShare] = useState<ShareState>({ status: "idle" });
  const [error, setError] = useState<string | null>(null);

  const downloadJson = () => {
    if (!result) return;
    const json = reportJson(buildReport(result, isMock, annotations));
    if (!json.ok) {
      setError(json.reason);
      return;
    }
    setError(null);
    downloadText(JSON_FILENAME, json.text, "application/json");
    toast.success("Report downloaded", JSON_FILENAME);
  };
  const downloadMarkdown = () => {
    if (!result) return;
    downloadText(MARKDOWN_FILENAME, reportMarkdown(buildReport(result, isMock, annotations)), "text/markdown");
    toast.success("Report downloaded", MARKDOWN_FILENAME);
  };

  const makeLink = () => {
    const encoded = encodeShare(workspace);
    if (!encoded.ok) {
      setShare({ status: "too_large", size: encoded.size });
      return;
    }
    const url = shareUrl(window.location, encoded.encoded);
    setShare({ status: "ready", url, copied: "pending" });
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard) {
      setShare({ status: "ready", url, copied: "no" });
      return;
    }
    clipboard.writeText(url).then(
      () => setShare({ status: "ready", url, copied: "yes" }),
      () => setShare({ status: "ready", url, copied: "no" }),
    );
  };

  return (
    <section aria-labelledby="export-heading" className="border-t border-border px-4 py-4">
      <h2 className="text-[13px] font-semibold text-text" id="export-heading">Export</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn btn-secondary btn-sm" disabled={!result} onClick={downloadMarkdown} type="button"><Download aria-hidden="true" size={16} strokeWidth={1.5} /> Markdown</button>
        <button className="btn btn-secondary btn-sm" disabled={!result} onClick={downloadJson} type="button"><Download aria-hidden="true" size={16} strokeWidth={1.5} /> JSON</button>
        <button className="btn btn-secondary btn-sm" disabled={!workspace.yaml.trim()} onClick={makeLink} type="button"><Link aria-hidden="true" size={16} strokeWidth={1.5} /> Share link</button>
      </div>
      <p className="mt-2 text-[12px] leading-5 text-text-2">
        {result ? "Reports include the findings, steps, assumptions, coverage and bound." : "Reports are available after a séance."} A share link keeps the automations and house spec in the link itself; nothing is uploaded.
      </p>
      {error && <p className="mt-2 text-[12px] text-ghost" role="alert">{error}</p>}
      {share.status === "too_large" && (
        <p className="mt-2 text-[12px] leading-5 text-warn" role="alert">
          This workspace is too large for a link ({share.size.toLocaleString("en")} characters; the limit is {SHARE_MAX_CHARS.toLocaleString("en")}). Download the Markdown or JSON report instead.
        </p>
      )}
      {share.status === "ready" && (
        <div className="mt-2">
          <label className="text-[12px] text-text-2" htmlFor="share-url">Share link</label>
          <input className="mt-1 h-8 w-full rounded-control border border-border bg-bg px-2 font-mono text-[12px] text-text" id="share-url" onFocus={(event) => event.currentTarget.select()} readOnly value={share.url} />
          <p aria-live="polite" className="mt-1 text-[12px] text-text-2">
            {share.copied === "yes" ? "Link copied." : share.copied === "no" ? "Copy failed. Select the link and copy it." : ""}
          </p>
        </div>
      )}
    </section>
  );
}
