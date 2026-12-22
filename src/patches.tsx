import { useState } from "react";
import { GitPullRequest, Languages, PencilLine } from "lucide-react";
import { keptReviews, Preview } from "./contribute.tsx";
import { change, createPatch, editable, readEdit, type Edit } from "./patch.ts";
import { hasTranslations, mirrorHref, translationHref } from "./project.ts";
import { Notice, useResource } from "./resource.tsx";
import { loadFiles } from "./snapshot.ts";
import { replacePhrase, translationStrings } from "./translation.ts";
import { Inbox } from "./inbox/panel.tsx";
import { useInbox } from "./inbox/client.ts";
import { forProject, destination } from "./inbox/target.ts";

const folder = "public/translations";
const names = new Intl.DisplayNames(["en"], { type: "language" });
const languageName = (code: string) => names.of(code) || code;
type Target = { repo: string; head: string; community?: string };

function LanguagePicker({ repo, head }: Target) {
  const result = useResource(loadFiles, JSON.stringify([repo, head, folder]));
  if (!result.data || result.error)
    return <Notice resource={result} loading="Finding languages…" />;
  if (result.data.type !== "tree") return null;
  const choices = result.data.entries
    .filter((row) => row.type === "tree" && /^[a-z]{2,3}$/.test(row.name))
    .map((row) => row.name)
    .sort((a, b) => languageName(a).localeCompare(languageName(b)));
  return (
    <label className="language">
      <Languages size={18} /> Suggest a translation
      <select
        value=""
        onChange={(event) => (location.hash = translationHref(repo, event.target.value))}
      >
        <option disabled value="">
          Choose a language
        </option>
        {choices.map((code) => (
          <option value={code} key={code}>
            {languageName(code)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Patches({ repo, head, community }: Target) {
  const tokens = keptReviews(repo);
  const { enabled, rows, fork } = useInbox(repo);
  const inboxFirst = enabled || rows.length > 0 || !!destination(forProject(repo)!, fork);
  const root = useResource(loadFiles, JSON.stringify([repo, head, ""]));
  const readme =
    root.data?.type === "tree" &&
    root.data.entries.find((item) => item.type === "blob" && /^readme\.md$/i.test(item.name));
  return (
    <>
      {inboxFirst && <Inbox repo={repo} />}
      <section className="patch-start">
        <h2>Suggest a change</h2>
        <p>Edit a file, preview the diff and submit it here. No account required.</p>
        <div className="actions">
          {readme && (
            <a className="primary" href={mirrorHref(repo, "files", head, readme.name)}>
              <PencilLine size={15} /> Improve the README
            </a>
          )}
          <a className={readme ? "subtle" : "primary"} href={mirrorHref(repo)}>
            Choose a file
          </a>
        </div>
        {hasTranslations(repo) && <LanguagePicker repo={repo} head={head} />}
        {community && (
          <p>
            You can also discuss changes in{" "}
            <a href={mirrorHref(repo, "discussions")}>{community}</a>.
          </p>
        )}
      </section>
      {!inboxFirst && <Inbox repo={repo} />}
      {tokens.length > 0 && (
        <>
          <div className="section-bar">
            <h2>Saved for review</h2>
            <small>This browser only</small>
          </div>
          <ul className="topics">
            {tokens.map((token) => {
              const edit = readEdit(repo, token);
              return (
                <li key={token}>
                  <a href={mirrorHref(repo, "patches") + "/share/" + token}>
                    <GitPullRequest size={17} />
                    <span className="topic-text">
                      <strong>{edit.title}</strong>
                      <small>
                        {edit.path} · {edit.sha.slice(0, 8)}
                        {edit.sha !== head && " · Earlier revision"}
                      </small>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}

async function loadPhrases(key: string, signal: AbortSignal) {
  const [repo, sha, path] = JSON.parse(key);
  const file = await loadFiles(key, signal);
  if (!editable(file, path)) throw new Error("This translation is unavailable.");
  return {
    strings: translationStrings(file.text),
    before: file.text,
    base: { repo, sha, path, oid: file.oid },
  };
}

export function Translation({ repo, head, language, community }: Target & { language: string }) {
  const path = folder + "/" + language + "/default.json";
  const result = useResource(loadPhrases, JSON.stringify([repo, head, path]));
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [value, setValue] = useState("");
  const [preview, setPreview] = useState<{ edit: Edit; diff: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const file = result.data;
  if (!file || result.error) return <Notice resource={result} loading="Reading the translation…" />;
  const { strings, before, base } = file;
  const term = query.trim().toLowerCase();
  const matches = Object.entries(strings).filter(
    ([key, text]) => text.toLowerCase().includes(term) || key.toLowerCase().includes(term),
  );
  async function propose() {
    setBusy(true);
    setError("");
    try {
      const after = replacePhrase(strings, selected, value);
      const edit = change(
        base,
        before,
        after,
        ("Update " + languageName(language) + " translation of " + selected).slice(0, 100),
      );
      setPreview({ edit, diff: await createPatch(before, edit) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not prepare the patch.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="code-heading">
        <h2>{languageName(language)} translation</h2>
        <a className="code-link" href={mirrorHref(repo, "files", head, path)}>
          View source
        </a>
      </div>
      {preview ? (
        <>
          <button className="subtle back-phrase" onClick={() => setPreview(undefined)}>
            Back to edit
          </button>
          <Preview proposal={preview} author community={community} />
        </>
      ) : selected ? (
        <section className="editor phrase">
          <code>{selected}</code>
          <p dir="auto">{strings[selected]}</p>
          <label>
            Suggested wording
            <textarea
              autoFocus
              dir="auto"
              value={value}
              disabled={busy}
              onChange={(event) => {
                setValue(event.target.value);
                setError("");
              }}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button
              className="primary"
              onClick={propose}
              disabled={busy || !value.trim() || value === strings[selected]}
            >
              Preview changes
            </button>
            <button className="subtle" disabled={busy} onClick={() => setSelected("")}>
              Choose another phrase
            </button>
          </div>
        </section>
      ) : (
        <section className="phrase-search">
          <label>
            Find a phrase
            <input
              type="search"
              value={query}
              placeholder="Search by wording or key"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <small>
            {matches.length > 20
              ? "First 20 of " + matches.length + " matches"
              : matches.length
                ? "Select a phrase to edit"
                : "No matches. Try a shorter phrase."}
          </small>
          {matches.slice(0, 20).map(([key, text]) => (
            <button
              key={key}
              onClick={() => {
                setSelected(key);
                setValue(text);
                setError("");
              }}
            >
              <span dir="auto">{text}</span>
              <code>{key}</code>
              <PencilLine size={15} />
            </button>
          ))}
        </section>
      )}
    </>
  );
}
