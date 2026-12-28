import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  Download,
  GitBranch,
  MessagesSquare,
  Search,
} from "lucide-react";
import {
  examples,
  commitHref,
  projects,
  hasProject,
  mirrorHref,
  publicProject,
  savedSnapshots,
} from "./project.ts";
import { loadMirrorProject } from "./snapshot.ts";
import { useResource } from "./resource.tsx";
import { useOpenCount } from "./inbox/panel.tsx";
import { Compare, Faq, Flow, Guarantees, Halves, Roadmap, Why } from "./landing.tsx";

function Forest({
  y,
  slope,
  size,
  fill,
}: {
  y: number;
  slope: number;
  size: number;
  fill: string;
}) {
  const ground = (x: number) =>
    Math.round(y + slope * x + Math.cos(x / 91) * 16 + Math.sin(x / 37) * 6);
  return (
    <g fill={fill}>
      <path
        d={
          "M0 551 " +
          Array.from({ length: 91 }, (_, i) => "L" + i * 10 + " " + ground(i * 10)).join(" ") +
          " L900 551Z"
        }
      />
      {Array.from({ length: Math.floor(1800 / size) }, (_, i) => {
        const x = Math.round(((i + 0.45 * Math.cos(i * 57)) * size) / 2);
        const scale = size * (1.1 + 0.51 * Math.sin(i * 27) + 0.33 * Math.cos(i * 83));
        return (
          <use
            key={i}
            href="#fir"
            transform={"translate(" + x + " " + (ground(x) + 6) + ") scale(" + scale + ")"}
          />
        );
      })}
    </g>
  );
}

function Valley() {
  return (
    <svg
      className="valley"
      aria-hidden="true"
      viewBox="0 0 900 550"
      preserveAspectRatio="xMaxYMax slice"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="var(--sky)" />
          <stop offset=".6" stopColor="var(--horizon)" />
        </linearGradient>
        <linearGradient id="sun" x2="0" y2="1">
          <stop stopColor="var(--sun)" />
          <stop offset="1" stopColor="var(--horizon)" />
        </linearGradient>
        <path
          id="fir"
          d="M0 -2.8L-.28 -1.86L-.14 -1.93L-.44 -1.21L-.24 -1.31L-.61 -.51L-.39 -.63L-.77 0L.77 0L.39 -.63L.6 -.51L.23 -1.31L.44 -1.21L.14 -1.93L.28 -1.86Z"
        />
        <g id="node">
          <circle r="12" fill="#ffedba" />
          <circle r="6" fill="#285347" />
        </g>
      </defs>
      <path fill="url(#sky)" d="M0 0H900V550H0z" />
      <circle cx="555" cy="192" r="100" fill="url(#sun)" />
      <g fill="none" stroke="var(--rays)" strokeWidth="1.5">
        <circle cx="555" cy="192" r="120" />
        <circle cx="555" cy="192" r="157" />
        <circle cx="555" cy="192" r="198" />
      </g>
      <path
        fill="var(--cloud)"
        d="M280 136h204c-38-8-70-5-95-13-19-6-42-5-60 3zM610 186h221l-60-8-30 2-51-5zM682 90h124l-46-7-22 3z"
      />
      <path
        fill="var(--far)"
        d="M0 330l134-97 54 10 61-41 15 4 46-36 37 21 12-1 90 64 44-26 39 10 53-35 56 10 64-52 17 2 50-45 33 18 95-21v415H0z"
      />
      <path
        fill="var(--rock)"
        d="M0 389L170 262 222 285 339 223 394 256 430 263 522 324 660 241 690 235 801 157 830 184 900 142V550H0Z"
      />
      <path
        fill="var(--far)"
        d="M801 157l-36 52 7-3-50 40 47-15-81 48 76-33 40-53 8 12zM339 223l55 33 36 7 92 61-107-44-24-2z"
      />
      <path fill="var(--ridge)" d="M0 381L240 291 315 305 522 351 703 272 900 177V550H0Z" />
      <Forest y={324} slope={0.18} size={12} fill="var(--woods)" />
      <Forest y={485} slope={-0.23} size={18} fill="var(--slope)" />
      <Forest y={382} slope={0.18} size={24} fill="var(--hill)" />
      <Forest y={630} slope={-0.31} size={25} fill="var(--pine)" />
      <g fill="var(--front)">
        <use href="#fir" transform="translate(851 446) scale(102)" />
        <use href="#fir" transform="translate(783 453) scale(65)" />
        <use href="#fir" transform="translate(720 482) scale(55)" />
        <use href="#fir" transform="translate(890 476) scale(78)" />
        <path d="M0 530Q455 570 900 360V550H0Z" />
      </g>
      <g fill="none" stroke="#ffedba" strokeWidth="4" strokeLinecap="round">
        <path d="M80 535L315 456H526Q551 456 570 439L691 318Q707 302 731 302H900" />
        <path d="M315 456L417 354Q433 338 455 338H536Q558 338 574 354L610 399" />
        <path d="M457 338L531 264Q543 252 563 252H637" strokeDasharray="2 11" />
      </g>
      <use href="#node" x="315" y="456" />
      <use href="#node" x="457" y="338" />
      <use href="#node" x="610" y="399" />
      <use href="#node" x="485" y="456" />
      <use href="#node" x="751" y="302" />
      <circle cx="637" cy="252" r="11" fill="#ee9948" stroke="#fff1cd" strokeWidth="5" />
      <g stroke="var(--slope)" strokeWidth="2.5" fill="none" strokeLinecap="round">
        <path d="M431 110q10 0 16 6 3-9 13-11M470 82q6 1 10 5 4-7 10-8M462 126q6 0 11 5 2-6 9-8" />
      </g>
    </svg>
  );
}
export const descriptions: Record<string, string> = {
  "bitsocialnet/gitcommons": "A home for open source projects you can take with you.",
  "bitsocialnet/5chan": "A peer-to-peer imageboard built on Bitsocial.",
  "bitsocialnet/seedit": "Community forums and link sharing on Bitsocial.",
};
function Repository({ repo }: { repo: string }) {
  const { data, error, retry } = useResource(loadMirrorProject, repo);
  const open = useOpenCount(repo);
  // A followed repository can save a new revision while this row stays mounted.
  useEffect(() => {
    function saved(event: Event) {
      if ((event as CustomEvent<string>).detail === repo) retry();
    }
    window.addEventListener("gitcommons-saved", saved);
    window.addEventListener("gitcommons-refreshed", saved);
    return () => {
      window.removeEventListener("gitcommons-saved", saved);
      window.removeEventListener("gitcommons-refreshed", saved);
    };
  }, [repo, retry]);
  return (
    <li>
      <div className="repo-title">
        <GitBranch size={21} />
        <a href={mirrorHref(repo)}>
          {repo.split("/")[0]} / <strong>{data?.name || repo.split("/")[1]}</strong>
        </a>
      </div>
      <p>
        {data?.replica
          ? data.replica.count +
            (data.replica.count === 1 ? " commit" : " commits") +
            " · saved on device"
          : data?.snapshot
            ? descriptions[repo] || data.description || data.head.subject
            : descriptions[repo] || data?.description || data?.head.subject}
        {data && (
          <small>
            {data.snapshot && (
              <>
                {savedSnapshots.has(repo)
                  ? "Saved offline"
                  : data.snapshot.count.toLocaleString() + " commits"}{" "}
                ·{" "}
              </>
            )}
            <a href={commitHref(repo, data.head.sha)} title={data.head.subject}>
              <code>{data.head.sha.slice(0, 8)}</code>
            </a>
          </small>
        )}
      </p>
      <div className="repo-links">
        {data?.replica && <a href={"#/seed/" + repo}>Share</a>}
        {(data?.snapshot || data?.replica?.signature) && (
          <a href={mirrorHref(repo, "patches")}>
            {open ? "Patches (" + open + ")" : data.snapshot ? "Contribute" : "Patches"}
          </a>
        )}
        {error && <span>Mirror unavailable</span>}
        {data?.config || examples[repo] ? (
          <a href={"#/" + repo + "/discussions"}>Discussions</a>
        ) : null}
      </div>
    </li>
  );
}
const portable = import.meta.env.PROD && !document.documentElement.hasAttribute("data-portable");
function GetApp() {
  const [size, setSize] = useState<number>();
  useEffect(() => {
    const controller = new AbortController();
    fetch("./gitcommons.zip", { method: "HEAD", signal: controller.signal })
      .then((response) => {
        const length = Number(response.headers.get("content-length"));
        if (response.ok && length) setSize(Math.ceil(length / 1048576));
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return (
    <section className="wrap portable" id="download">
      <div>
        <h2>Run your own copy</h2>
        <p>
          Install from your browser’s menu or unzip the app and follow START.txt. Export your
          browser repositories separately as Git bundles.
        </p>
      </div>
      <a className="primary" href="./gitcommons.zip" download>
        <Download size={17} /> Download app{size ? " · " + size + " MiB" : ""}
      </a>
    </section>
  );
}
export function Home({ open }: { open: () => void }) {
  useEffect(() => {
    document.title = "GitCommons · The GitHub alternative nobody owns";
  }, []);
  const saved = projects();
  const source = publicProject("bitsocialnet/gitcommons");
  const directory = (
    <section className="wrap directory" id="repositories" aria-labelledby="repositories-title">
      <div className="directory-head">
        <h2 id="repositories-title">{saved.length ? "Repositories" : "Start a repository"}</h2>
        <a className="subtle" href="#/recover">
          Restore signing key
        </a>
        <a className="subtle" href="#/import">
          Import Git bundle
        </a>
        <button className="icon" onClick={open}>
          <Search size={16} /> Find another
        </button>
      </div>
      {saved.length === 0 && (
        <div className="empty-repos">
          <p>
            Nothing is saved in this browser yet. Create a repository, bring an existing branch as a
            Git bundle, or paste an invite from a peer.
          </p>
          <div className="actions">
            <a className="primary" href="#/new">
              New repository <ArrowRight size={17} />
            </a>
            <a className="subtle" href="#/join">
              <Download size={16} /> Get from a peer
            </a>
          </div>
        </div>
      )}
      <ul>
        {saved.map((repo) => (
          <Repository key={repo} repo={repo} />
        ))}
      </ul>
      {Object.keys(examples).some((repo) => !hasProject(repo)) && (
        <div className="community-links">
          <MessagesSquare size={18} /> Join a live discussion{" "}
          {Object.keys(examples)
            .filter((r) => !hasProject(r))
            .map((repo) => (
              <a key={repo} href={"#/" + repo + "/discussions"}>
                {repo}
              </a>
            ))}
        </div>
      )}
    </section>
  );
  return (
    <main className="landing">
      <section className="landscape">
        <Valley />
        <div className="wrap">
          <div className="intro">
            <h1>
              The GitHub alternative <span>nobody owns.</span>
            </h1>
            <p>
              Explore real Git history, suggest a change and keep a project online for others. All
              from your browser, without signing up.
            </p>
            <div className="actions">
              {source && (
                <a className="primary" href={mirrorHref(source.repo)}>
                  Explore GitCommons <ArrowRight size={18} />
                </a>
              )}
              <a className={source ? "subtle" : "primary"} href="#/new">
                New repository
              </a>
              {!source && (
                <a className="subtle" href="#/join">
                  Get from a peer
                </a>
              )}
            </div>
            <p className="intro-note">
              Working prototype ·{" "}
              {source && (
                <>
                  <a href="#/join">Get from a peer</a> ·{" "}
                </>
              )}
              <a href="#/rad">Browse Radicle</a> ·{" "}
              <button onClick={() => jump("why")}>
                How it works <ArrowDown size={14} aria-hidden="true" />
              </button>
            </p>
          </div>
        </div>
      </section>
      {saved.length > 0 && directory}
      <Why />
      <Halves />
      <Flow />
      <Guarantees />
      <Compare />
      <Roadmap />
      <Faq />
      {saved.length === 0 && directory}
      {portable && <GetApp />}
    </main>
  );
}
function jump(id: string) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
}
