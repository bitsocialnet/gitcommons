import type { Mirror, ReadmeData } from "./types.ts";
import React, { useMemo, useEffect, useRef } from "react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { loadReadme, mirrorHref, resolveReadmeRef } from "./project.ts";
import { Notice, useResource } from "./resource.tsx";
import { blobUrl, imageAt, localBlob, loadMirrorReadme } from "./snapshot.ts";

function readmeContent(
  html: string,
  repo: string,
  branch?: string | null,
  mirror?: Mirror,
  file?: string,
  sha = mirror?.head.sha,
  at = sha,
) {
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      "div",
      "article",
      "section",
      "p",
      "picture",
      "img",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "a",
      "ul",
      "ol",
      "li",
      "strong",
      "b",
      "em",
      "i",
      "code",
      "pre",
      "blockquote",
      "hr",
      "br",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "details",
      "summary",
      "del",
      "kbd",
      "sup",
      "sub",
    ],
    ALLOWED_ATTR: ["href", "src", "alt", "height", "width", "align", "data-path", "open"],
    ALLOW_DATA_ATTR: false,
  });
  if (!fragment) return "";
  const path =
    file ?? (fragment.querySelector("[data-path]")?.getAttribute("data-path") || "README.md");
  const revision = encodeURIComponent(branch || "HEAD");
  const blob = "https://github.com/" + repo + "/blob/" + revision + "/";
  const raw = "https://raw.githubusercontent.com/" + repo + "/" + revision + "/";
  for (const el of fragment.querySelectorAll("a[href], img[src]")) {
    const image = el.tagName === "IMG";
    const attr = image ? "src" : "href";
    const ref = el.getAttribute(attr) || "";
    try {
      const url = resolveReadmeRef(ref, image ? raw : blob, path);
      if (!["https:", "http:"].includes(url.protocol)) throw new Error();
      if (mirror && url.href.startsWith(image ? raw : blob)) {
        const prefix = image ? raw : blob;
        const local = decodeURIComponent(url.href.slice(prefix.length).split(/[?#]/)[0]);
        if (image) {
          if (sha !== mirror.head.sha) {
            // Only the newest commit has an index of its images. Look this one up in its own tree.
            el.removeAttribute(attr);
            el.setAttribute("data-file", local);
            if (/\.svg$/i.test(local)) el.setAttribute("data-svg", "true");
            continue;
          }
          const oid = mirror.images?.[local];
          if (!/^[0-9a-f]{40}$/.test(oid)) throw new Error();
          if (mirror.replica || mirror.snapshot) {
            el.removeAttribute(attr);
            el.setAttribute("data-oid", oid);
            if (/\.svg$/i.test(local)) el.setAttribute("data-svg", "true");
          } else el.setAttribute(attr, blobUrl(repo, oid));
          el.setAttribute("loading", "lazy");
        } else if (ref.startsWith("#")) {
          // The router owns the document hash. Let the renderer scroll to the heading.
          el.setAttribute("href", ref);
        } else {
          el.setAttribute(attr, mirrorHref(repo, "files", at, local));
        }
        continue;
      }
      if (image && (mirror || branch === null)) {
        el.replaceWith(el.getAttribute("alt") || "");
        continue;
      }
      el.setAttribute(attr, url.href);
      if (image) el.setAttribute("loading", "lazy");
      else {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    } catch {
      el.removeAttribute(attr);
    }
  }
  const wrapper = document.createElement("div");
  wrapper.append(fragment);
  return wrapper.innerHTML;
}

/** GitHub-style heading anchor: lowercase, keep letters, marks, numbers, "_", "-" and spaces as "-". */
const headingSlug = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replaceAll(" ", "-");

/** Scrolls to the heading an in-page link such as `#install` names. The router owns the hash. */
export function followHeadingLink(event: React.MouseEvent<HTMLElement>) {
  const href = (event.target as Element).closest("a")?.getAttribute("href");
  if (!href?.startsWith("#") || href.startsWith("#/")) return;
  event.preventDefault();
  let target = href.slice(1);
  try {
    target = decodeURIComponent(target);
  } catch {
    // Keep the raw fragment.
  }
  target = target.toLowerCase();
  const headings = event.currentTarget.querySelectorAll("h1,h2,h3,h4,h5,h6");
  Array.from(headings)
    .find((h) => headingSlug(h.textContent ?? "") === target)
    ?.scrollIntoView();
}

/**
 * Sanitized Markdown from the repository. Links and images resolve from `path` at commit `sha`.
 * Links to other files keep the branch or tag in `at`.
 */
export function Markdown({
  repo,
  mirror,
  branch,
  path,
  sha = mirror?.head.sha,
  at = sha,
  markdown,
  html: rendered,
}: ReadmeData & {
  repo: string;
  mirror?: Mirror;
  branch?: string | null;
  path?: string;
  sha?: string;
  at?: string;
}) {
  const html = useMemo(
    () =>
      readmeContent(
        rendered ?? marked.parse(markdown || "", { async: false }),
        repo,
        branch,
        mirror,
        path,
        sha,
        at,
      ),
    [rendered, markdown, repo, branch, mirror, path, sha, at],
  );
  const article = useRef<HTMLElement>(null);
  useEffect(() => {
    const images = article.current?.querySelectorAll<HTMLImageElement>(
      "img[data-oid], img[data-file]",
    );
    if (!images?.length) return;
    const controller = new AbortController();
    const urls: string[] = [];
    let active = true;
    const show = (img: HTMLImageElement) => {
      const { oid, file } = img.dataset;
      void (
        file
          ? imageAt(repo, sha!, file, controller.signal)
          : localBlob(repo, oid, controller.signal)
      )
        .then((file) => {
          if (!active) return;
          if (img.dataset.svg) {
            // Git blobs have no MIME type. Keep SVG in an image context,
            // without creating a same-origin SVG document URL or inserting markup.
            const reader = new FileReader();
            reader.onload = () => {
              if (active && typeof reader.result === "string") img.src = reader.result;
            };
            reader.readAsDataURL(file.slice(0, file.size, "image/svg+xml"));
            return;
          }
          const url = URL.createObjectURL(file);
          urls.push(url);
          img.src = url;
        })
        .catch(() => img.removeAttribute("src"));
    };
    // Screenshots are often most of a README. Read each one from Git when it is about to be seen.
    const near = new IntersectionObserver(
      (seen) => {
        for (const { isIntersecting, target } of seen) {
          if (!isIntersecting) continue;
          near.unobserve(target);
          show(target as HTMLImageElement);
        }
      },
      { rootMargin: "800px 0px" },
    );
    for (const img of images) near.observe(img);
    return () => {
      active = false;
      near.disconnect();
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [repo, html, mirror, sha]);
  return (
    <article
      ref={article}
      className="readme"
      onClick={(event) => {
        if (mirror) followHeadingLink(event);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export default function Readme({
  repo,
  branch,
  mirror,
  sha = mirror?.head.sha,
  at,
}: {
  repo: string;
  branch?: string;
  mirror?: Mirror;
  sha?: string;
  at?: string;
}) {
  const result = useResource(
    mirror ? loadMirrorReadme : loadReadme,
    mirror ? JSON.stringify([repo, sha]) : repo,
  );
  if (result.loading || result.error) return <Notice resource={result} loading="Loading README…" />;
  return result.data ? (
    <>
      {result.data.cachedAt && (
        <p className="offline">Saved README · {result.data.cachedAt.slice(0, 10)}</p>
      )}
      <Markdown
        {...result.data}
        repo={repo}
        mirror={mirror}
        sha={sha}
        at={at}
        branch={result.data.cachedAt ? null : branch}
      />
    </>
  ) : (
    <p className="notice">This repository has no README.</p>
  );
}
