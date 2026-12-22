import { useMemo, useState } from "react";
import { FileCode2, WrapText } from "lucide-react";
import { numberedDiff } from "../patch.ts";

export function PatchDiff({ diff, path, since }: { diff: string; path: string; since?: string }) {
  const [compare, setCompare] = useState(false);
  const [wrap, setWrap] = useState(true);
  const selected = compare && since !== undefined ? since : diff;
  const { lines, added, removed } = useMemo(() => numberedDiff(selected), [selected]);
  return (
    <section className="changes patch-diff">
      {since !== undefined && (
        <div className="diff-choice" role="group" aria-label="Compare revisions">
          <button aria-pressed={!compare} onClick={() => setCompare(false)}>
            Full patch
          </button>
          <button aria-pressed={compare} onClick={() => setCompare(true)}>
            Since previous revision
          </button>
        </div>
      )}
      <div className="diff-bar">
        <FileCode2 size={16} />
        <code>
          {path.split("/").map((part, index) => (
            <bdi key={index}>
              {index > 0 && (
                <>
                  /<wbr />
                </>
              )}
              {part}
            </bdi>
          ))}
        </code>
        <span className="plus" aria-label={added + " lines added"}>
          +{added}
        </span>
        <span className="minus" aria-label={removed + " lines removed"}>
          −{removed}
        </span>
        <button
          aria-label="Wrap lines"
          title="Wrap lines"
          aria-pressed={wrap}
          onClick={() => setWrap(!wrap)}
        >
          <WrapText size={16} />
        </button>
      </div>
      {lines.length ? (
        <pre tabIndex={0} aria-label="Changes" className={wrap ? "wrap-code" : ""}>
          {lines.map((line, index) => (
            <span
              className={line.kind}
              key={index}
              data-before={line.left ?? ""}
              data-after={line.right ?? ""}
            >
              <code>{line.text.replace(/\r$/, "") || " "}</code>
            </span>
          ))}
        </pre>
      ) : (
        <p>No text changes since the previous revision.</p>
      )}
    </section>
  );
}
