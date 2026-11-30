import type { ReactNode } from "react";

/** Read-only YAML with line numbers. Shared entity IDs are marked so the connection is visible. */
function markShared(text: string, shared: string[], keyPrefix: string): ReactNode[] {
  if (shared.length === 0) return [text];
  const pattern = new RegExp(`(${shared.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  return text.split(pattern).map((part, index) =>
    shared.includes(part)
      ? <mark className="rounded-[3px] bg-ghost/15 px-0.5 text-ghost" key={`${keyPrefix}-${index}`}>{part}</mark>
      : <span key={`${keyPrefix}-${index}`}>{part}</span>,
  );
}

function YamlLine({ line, shared, index }: { line: string; shared: string[]; index: number }) {
  const match = line.match(/^(\s*)(- )?([A-Za-z_]+)(:)(.*)$/);
  if (!match) return <>{markShared(line, shared, `l${index}`)}</>;
  const [, indent, dash, key, colon, rest] = match;
  return (
    <>
      <span>{indent}</span>
      {dash && <span className="text-text-3">{dash}</span>}
      <span className="text-text-3">{key}</span>
      <span className="text-text-3">{colon}</span>
      <span className={key === "id" ? "font-medium text-text" : "text-text"}>{markShared(rest, shared, `v${index}`)}</span>
    </>
  );
}

export function YamlSnippet({ title, caption, yaml, shared }: { title: string; caption: string; yaml: string; shared: string[] }) {
  const lines = yaml.split("\n");
  return (
    <figure className="panel flex min-w-0 flex-col overflow-hidden">
      <figcaption className="flex h-11 items-center justify-between gap-3 border-b border-border px-4">
        <span className="text-[13px] font-semibold text-text">{title}</span>
        <span className="truncate text-[12px] text-text-3">{caption}</span>
      </figcaption>
      <pre className="flex-1 overflow-x-auto bg-bg py-3 font-mono text-[12px] leading-5"><code>{lines.map((line, index) => (
        <div className="flex" key={index}>
          <span aria-hidden="true" className="w-10 shrink-0 select-none pr-3 text-right text-text-3">{index + 1}</span>
          <span className="whitespace-pre pr-4"><YamlLine index={index} line={line} shared={shared} /></span>
        </div>
      ))}</code></pre>
    </figure>
  );
}
