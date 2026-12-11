import React, { useMemo } from "react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { loadReadme } from "./project.js";
import { Notice, useResource } from "./resource.jsx";

function readmeContent(html, repo, branch) {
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
    ALLOWED_ATTR: ["href", "src", "alt", "height", "width", "data-path", "open"],
    ALLOW_DATA_ATTR: false,
  });
  const path = fragment.querySelector("[data-path]")?.getAttribute("data-path") || "README.md";
  const revision = encodeURIComponent(branch || "HEAD");
  const blob = "https://github.com/" + repo + "/blob/" + revision + "/";
  const raw = "https://raw.githubusercontent.com/" + repo + "/" + revision + "/";
  for (const el of fragment.querySelectorAll("a[href], img[src]")) {
    const image = el.tagName === "IMG";
    const attr = image ? "src" : "href";
    const ref = el.getAttribute(attr);
    try {
      const relativeBase = new URL(path, image ? raw : blob);
      const url = new URL(ref, relativeBase);
      if (!["https:", "http:"].includes(url.protocol)) throw new Error();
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

export default function Readme({ repo, branch }) {
  const result = useResource(loadReadme, repo);
  const html = useMemo(
    () =>
      result.data &&
      readmeContent(result.data.html ?? marked.parse(result.data.markdown), repo, branch),
    [result.data, repo, branch],
  );
  if (result.loading || result.error) return <Notice resource={result} loading="Loading README…" />;
  return html ? (
    <article className="readme" dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <p className="notice">This repository has no README.</p>
  );
}
