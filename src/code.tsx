import { useEffect, useMemo, useState } from "react";

// Coloring is synchronous. Past this size it would hold up scrolling for little benefit.
const MAX_HIGHLIGHT = 300_000;

/** A file with line numbers. The text shows at once and gains colors when the highlighter arrives. */
export function Code({ text, path }: { text: string; path: string }) {
  const [html, setHtml] = useState<string>();
  useEffect(() => {
    let active = true;
    setHtml(undefined);
    if (text.length <= MAX_HIGHLIGHT)
      import("./highlight.ts")
        .then(({ highlight }) => active && setHtml(highlight(text, path)))
        .catch(() => {
          /* Plain text stays readable. */
        });
    return () => {
      active = false;
    };
  }, [text, path]);
  const numbers = useMemo(() => {
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    return Array.from({ length: Math.max(lines, 1) }, (_, i) => i + 1).join("\n");
  }, [text]);
  return (
    <div className="blob">
      <pre className="blob-lines" aria-hidden="true">
        {numbers}
      </pre>
      <pre className="blob-source" tabIndex={0} aria-label="File content">
        {html === undefined ? (
          <code>{text}</code>
        ) : (
          <code dangerouslySetInnerHTML={{ __html: html }} />
        )}
      </pre>
    </div>
  );
}
