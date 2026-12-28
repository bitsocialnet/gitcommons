import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CircleDot, FolderGit2, GitPullRequest, Network, Search } from "lucide-react";
import { catalog, isRepo, mirrorHref } from "./project.ts";
import { descriptions } from "./home.tsx";
import { Notice, useResource } from "./resource.tsx";
import { StarButton } from "./star-button.tsx";
import { SeedPicker } from "./radicle/page.tsx";
import { exploreDirectory, parseRadicleInput, seedOrder, type Directory } from "./radicle/api.ts";
import { radHref, radLink } from "./radicle/route.ts";

function Row({
  id,
  name,
  description,
  href,
  children,
}: {
  id: string;
  name: string;
  description?: string;
  href: string;
  children?: ReactNode;
}) {
  return (
    <li>
      <a href={href}>
        <FolderGit2 size={18} aria-hidden />
        <span className="topic-text">
          <strong>{name}</strong>
          <small>{description || "No description"}</small>
        </span>
        <span className="rad-counts">{children}</span>
      </a>
      <StarButton star={{ id, name, description }} compact />
    </li>
  );
}

const load = (key: string, signal: AbortSignal) => exploreDirectory(JSON.parse(key), signal);
const matches = (query: string) =>
  Object.keys(catalog).filter((repo) =>
    (repo + " " + (descriptions[repo] ?? "")).toLowerCase().includes(query.toLowerCase()),
  );

export function Explore({ seed: selected }: { seed?: string }) {
  const [query, setQuery] = useState("");
  const [directory, setDirectory] = useState<Directory>({
    seed: selected,
    query: "",
    page: 0,
    view: "featured",
  });
  const { query: submitted, page, view } = directory;
  const [error, setError] = useState("");
  const result = useResource(load, JSON.stringify(directory));
  const preferred = seedOrder()[0];
  const seed = result.data?.seed ?? directory.seed ?? preferred;
  const show = (next: Partial<Directory>) => setDirectory({ ...directory, seed, ...next });
  useEffect(() => {
    document.title = "Explore · GitCommons";
  }, []);
  function submit(event: FormEvent) {
    event.preventDefault();
    const value = query.trim();
    const parsed = parseRadicleInput(value);
    if (parsed) {
      location.hash = parsed.seed ? radHref(parsed.seed, parsed.rid) : radLink(parsed.rid);
      return;
    }
    if (value.startsWith("rad:")) return setError("That is not a valid Radicle ID.");
    if (isRepo(value) && catalog[value.toLowerCase()]) {
      location.hash = mirrorHref(value.toLowerCase());
      return;
    }
    setError("");
    show({ query: value, page: 0 });
  }
  const local = matches(submitted);
  const rows = result.data?.rows ?? [];
  return (
    <main className="workspace rad-explore">
      <header className="rad-explore-head">
        <div>
          <h1>Explore</h1>
          <p>
            Projects on GitCommons and the public Radicle network. Star one to follow its commits,
            issues and patches.
          </p>
        </div>
      </header>
      <form className="rad-search" onSubmit={submit} role="search">
        <label htmlFor="rad-query" className="visually-hidden">
          Search repositories or open a Radicle ID
        </label>
        <Search size={17} aria-hidden />
        <input
          id="rad-query"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by name, or paste a Radicle ID or link"
          autoCapitalize="off"
          spellCheck={false}
        />
        <button className="primary">{parseRadicleInput(query) ? "Open" : "Search"}</button>
      </form>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {local.length > 0 && (
        <section aria-labelledby="explore-projects">
          <div className="explore-bar">
            <h2 id="explore-projects">On GitCommons</h2>
          </div>
          <ul className="topics rad-repos">
            {local.map((repo) => (
              <Row
                key={repo}
                id={repo}
                name={repo}
                description={descriptions[repo]}
                href={mirrorHref(repo)}
              />
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="explore-radicle">
        <div className="explore-bar">
          <h2 id="explore-radicle">On Radicle</h2>
          {submitted ? (
            <button className="link" onClick={() => (setQuery(""), show({ query: "", page: 0 }))}>
              Clear search
            </button>
          ) : (
            <div className="view-switch" role="group" aria-label="Radicle repositories">
              {(["featured", "active"] as const).map((name) => (
                <button
                  key={name}
                  aria-pressed={view === name}
                  onClick={() => show({ view: name, page: 0 })}
                >
                  {name === "featured" ? "Seed’s picks" : "Recently active"}
                </button>
              ))}
            </div>
          )}
          <SeedPicker seed={seed} />
        </div>
        {!directory.seed && result.data && seed !== preferred && (
          <p role="status" className="explore-note">
            {preferred} did not answer. Showing {seed}.
          </p>
        )}
        {!result.data || result.loading || result.error ? (
          <Notice
            resource={result}
            loading={directory.seed ? "Asking " + seed + "…" : "Finding a public Radicle seed…"}
          />
        ) : rows.length ? (
          <ul className="topics rad-repos">
            {rows.map((repo) => (
              <Row
                key={repo.rid}
                id={repo.rid}
                name={repo.name}
                description={repo.description}
                href={radHref(seed, repo.rid)}
              >
                {repo.issues.open ? (
                  <span title={repo.issues.open + " open issues"}>
                    <CircleDot size={14} aria-hidden /> {repo.issues.open}
                  </span>
                ) : null}
                {repo.patches.open ? (
                  <span title={repo.patches.open + " open patches"}>
                    <GitPullRequest size={14} aria-hidden /> {repo.patches.open}
                  </span>
                ) : null}
                {repo.seeding ? (
                  <span title={repo.seeding + " nodes keep a copy"}>
                    <Network size={14} aria-hidden /> {repo.seeding}
                  </span>
                ) : null}
              </Row>
            ))}
          </ul>
        ) : (
          <p className="notice">
            {submitted
              ? "No repositories match on " + seed + "."
              : page
                ? "No more repositories."
                : "This seed lists no repositories."}
          </p>
        )}
        {!submitted && view === "active" && !result.loading && (page > 0 || rows.length === 30) && (
          <nav className="code-pages" aria-label="Repository pages">
            {page > 0 && (
              <button className="subtle" onClick={() => show({ page: page - 1 })}>
                Newer
              </button>
            )}
            {rows.length === 30 && (
              <button className="subtle" onClick={() => show({ page: page + 1 })}>
                Older
              </button>
            )}
          </nav>
        )}
      </section>
    </main>
  );
}
