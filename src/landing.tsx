import type { ReactNode } from "react";
import {
  ArrowRight,
  Check,
  Fingerprint,
  KeyRound,
  Minus,
  PackageOpen,
  RadioTower,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import mark from "../design/logo/gitcommons-mark-on-light.svg";
import darkMark from "../design/logo/gitcommons-mark-on-dark.svg";
import { hasTranslations, mirrorHref } from "./project.ts";

const layers = [
  {
    name: "Community",
    github: "Profiles, stars, Explore, Discussions, Sponsors",
    open: "Bitsocial communities and profiles",
  },
  {
    name: "Collaboration",
    github: "Issues, pull requests, reviews",
    open: "Signed patches and issues, Radicle-style",
  },
  { name: "Code", github: "Repositories on GitHub servers", open: "Plain Git, copied peer to peer" },
  {
    name: "Infrastructure",
    github: "Actions runners, hosting, search",
    open: "Seeders and CI runners anyone can offer",
  },
];

export function Why() {
  return (
    <section className="l-section why" id="why" aria-labelledby="why-title">
      <div className="wrap why-grid">
        <div className="l-copy">
          <h2 id="why-title">Git is already decentralized. GitHub isn’t.</h2>
          <p className="l-lead">
            A full Git clone takes your code and history with you. Your pull requests, issues,
            discussions, stars, sponsors and CI stay on the platform.
          </p>
          <p className="l-lead">
            In GitCommons you can submit a patch, review a revision and accept it as a Git
            commit. Keep the branch available to peers or bring a Bitsocial discussion into
            your project.
          </p>
        </div>
        <figure className="unbundle">
          <div className="stack stack-github">
            <h3>GitHub</h3>
            <ul>
              {layers.map((layer) => (
                <li key={layer.name}>
                  <strong>{layer.name}</strong>
                  <span>{layer.github}</span>
                </li>
              ))}
            </ul>
            <figcaption>One company runs every layer</figcaption>
          </div>
          <ArrowRight className="unbundle-arrow" size={26} aria-hidden="true" />
          <div className="stack stack-commons">
            <h3>GitCommons</h3>
            <ul>
              {layers.map((layer, i) => (
                <li key={layer.name} className={"stratum s" + (i + 1)}>
                  <strong>{layer.name}</strong>
                  <span>{layer.open}</span>
                </li>
              ))}
            </ul>
            <figcaption>The plan for an open forge</figcaption>
          </div>
        </figure>
      </div>
    </section>
  );
}

function Half({
  name,
  role,
  brings,
  lacks,
  today,
}: {
  name: string;
  role: string;
  brings: string[];
  lacks: string;
  today: ReactNode;
}) {
  return (
    <article className="half">
      <h3>{name}</h3>
      <p className="half-role">{role}</p>
      <ul className="brings">
        {brings.map((item) => (
          <li key={item}>
            <Check size={17} aria-hidden="true" />
            {item}
          </li>
        ))}
      </ul>
      <p className="lacks">
        <Minus size={17} aria-hidden="true" />
        <span>
          <strong>Missing on its own:</strong> {lacks}
        </span>
      </p>
      <p className="today">
        <strong>In GitCommons today:</strong> {today}
      </p>
    </article>
  );
}

export function Halves() {
  return (
    <section className="l-section halves" id="stack" aria-labelledby="stack-title">
      <div className="wrap">
        <div className="l-copy centered">
          <h2 id="stack-title">Radicle for the code. Bitsocial for the community.</h2>
          <p className="l-lead">
            Two open networks have each solved half of what a forge needs. GitCommons joins them
            instead of reinventing either one.
          </p>
        </div>
        <div className="halves-grid">
          <Half
            name="Radicle"
            role="Peer-to-peer code collaboration"
            brings={[
              "Git repositories replicated across a peer-to-peer network, with no central host",
              "Issues, patches and reviews stored as signed Git objects that work offline",
              "Delegates and signature thresholds that decide who can merge",
            ]}
            lacks="profiles, feeds, discovery and community spaces. Publishing also needs a Radicle node, so every contributor has to install one."
            today={
              <>
                open any repository on public Radicle seeds with its files, history, issues, patches
                and reviews, then copy it into GitCommons with its full history.{" "}
                <a href="#/rad">Browse Radicle</a>.
              </>
            }
          />
          <span className="halves-plus" aria-hidden="true">
            +
          </span>
          <Half
            name="Bitsocial"
            role="Peer-to-peer social network"
            brings={[
              "Communities that already run 5chan and Seedit with no central server",
              "One account for Seedit, GitCommons and every other Bitsocial app, backed by a key you can download",
              "Anti-spam challenges that each community chooses for itself",
              "Public RPC, so people join from a browser or phone without running a server",
            ]}
            lacks="a code layer. Bitsocial is not built to store Git history."
            today={
              <>
                link a Bitsocial community as a project’s Discussions tab and post without leaving
                GitCommons. Try{" "}
                <a href="#/bitsocialnet/5chan/discussions">5chan Feedback</a> or{" "}
                <a href="#/bitsocialnet/seedit/discussions">AskSeedit</a>.
              </>
            }
          />
        </div>
        <div className="joined">
          <img className="light-mark" src={mark} alt="" width="44" height="44" />
          <img className="dark-mark" src={darkMark} alt="" width="44" height="44" />
          <p>
            <strong>Together they make a forge nobody owns:</strong> code that lasts as long as
            anyone keeps a copy, and a community no platform can evict.
          </p>
        </div>
      </div>
    </section>
  );
}

const steps = [
  {
    name: "Create",
    text: "Start a repository in your browser, import an existing branch, or copy any Radicle repository with its full history. Commits are real Git objects saved on your device, and the browser generates your publishing key.",
    link: ["#/new", "New repository"],
  },
  {
    name: "Share",
    text: "Send an invite. Peers copy the full history straight from your browser over WebRTC, then follow every signed update you publish.",
    link: ["#/join", "Get from a peer"],
  },
  {
    name: "Contribute",
    text: "Edit a file, preview the diff and submit a patch to the project inbox. Maintainers can request changes or accept the patch as a Git commit. You’ll see their signed reply in GitCommons.",
  },
  {
    name: "Discuss",
    text: "Ask questions and discuss changes in the project’s Bitsocial community. Read the discussion in GitCommons or any Bitsocial client.",
    link: ["#/bitsocialnet/5chan/discussions", "See a live discussion"],
  },
];

export function Flow() {
  return (
    <section className="l-section flow" id="about" aria-labelledby="flow-title">
      <div className="wrap">
        <div className="l-copy">
          <h2 id="flow-title">From first commit to first contributor.</h2>
          <p className="l-lead">
            GitCommons runs entirely in your browser. There is nothing to install, and you can start
            without an account.
          </p>
        </div>
        <ol className="flow-steps">
          {steps.map((step) => (
            <li key={step.name}>
              <h3>{step.name}</h3>
              <p>{step.text}</p>
              {step.link && (
                <a href={step.link[0]}>
                  {step.link[1]} <ArrowRight size={15} aria-hidden="true" />
                </a>
              )}
              {step.name === "Contribute" && hasTranslations("bitsocialnet/seedit") && (
                <a href={mirrorHref("bitsocialnet/seedit", "patches")}>
                  Translate Seedit <ArrowRight size={15} aria-hidden="true" />
                </a>
              )}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const guarantees = [
  {
    icon: ShieldCheck,
    title: "Signed updates",
    text: "When you follow a publisher, your browser checks their signature and the Git history before replacing your copy.",
  },
  {
    icon: Fingerprint,
    title: "Your key is your identity",
    text: "Start without signing up. The optional Bitsocial account stores only an encrypted copy of your key, so the service cannot use it, and you can download the key and leave at any time.",
  },
  {
    icon: KeyRound,
    title: "Encrypted key backup",
    text: "Save your publishing key as a passphrase-encrypted file (AES-256-GCM) and restore it on another device, even offline.",
  },
  {
    icon: RadioTower,
    title: "Always-on seeders",
    text: "Keep a repository reachable from an open tab, or run the headless seeder on any machine with one command. Anyone can seed.",
  },
  {
    icon: WifiOff,
    title: "Works offline",
    text: "Choose Save offline on a public project to keep a verified copy of the branch in your browser. Export a backup in case your browser clears its storage.",
  },
  {
    icon: PackageOpen,
    title: "Take your code with you",
    text: "Download the branch as a Git bundle and clone it with ordinary Git. You can also download GitCommons and run your own copy.",
  },
];

export function Guarantees() {
  return (
    <section className="l-section guarantees" id="trust" aria-labelledby="trust-title">
      <div className="wrap guarantees-grid">
        <div className="l-copy sticky">
          <h2 id="trust-title">Keep a copy you can use on your own.</h2>
          <p className="l-lead">
            Your browser can hold the entire history of a branch. You choose when to share it,
            who to follow and where to keep a backup.
          </p>
        </div>
        <ul className="guarantee-list">
          {guarantees.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <Icon size={22} aria-hidden="true" />
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// One element, so the mobile comparison grid keeps the badge and its text beside the label.
const Soon = ({ children, label = "Planned" }: { children: ReactNode; label?: string }) => (
  <span>
    <span className="soon">{label}</span> {children}
  </span>
);
const rows: [string, ReactNode, ReactNode, ReactNode][] = [
  [
    "Who runs it",
    "One company",
    "Anyone running a node",
    "Anyone with a browser, seeder or Bitsocial node",
  ],
  [
    "Where code lives",
    "GitHub’s servers",
    "Every node that seeds it",
    "Every browser and seeder that follows it",
  ],
  ["To get started", "Create an account", "Install Radicle and run a node", "Open a web page"],
  [
    "Identity",
    "An account that can be suspended",
    "A node key with an alias",
    "A key in your browser, with an optional Bitsocial account",
  ],
  [
    "Patches and issues",
    "Pull requests and issues in GitHub’s database",
    "Signed Git objects",
    "Signed patches and reviews in GitCommons. Read-only Radicle issues and patches.",
  ],
  [
    "Community space",
    "GitHub Discussions",
    "Comments on issues and patches",
    "A Bitsocial community per project",
  ],
  [
    "Profiles and discovery",
    "Profiles, stars, Explore",
    "Node aliases only",
    <Soon label="Beta">Bitsocial accounts and profile nodes</Soon>,
  ],
  ["CI", "GitHub Actions", "Self-hosted on your node", <Soon>Any competing runner service</Soon>],
  ["Funding", "GitHub Sponsors", "None built in", <Soon>Funded issues, Bitsocial tips and grants</Soon>],
];

export function Compare() {
  return (
    <section className="l-section compare" id="compare" aria-labelledby="compare-title">
      <div className="wrap">
        <div className="l-copy">
          <h2 id="compare-title">How GitCommons compares</h2>
          <p className="l-lead">
            GitHub has the social layer, and one company owns all of it. Radicle has no owner but
            asks every contributor to run a node. GitCommons aims for both: no owner and nothing to
            install.
          </p>
        </div>
        <div className="compare-scroll" tabIndex={0} aria-labelledby="compare-title">
          <table>
            <thead>
              <tr>
                <td />
                <th scope="col">GitHub</th>
                <th scope="col">Radicle</th>
                <th scope="col" className="ours">
                  GitCommons
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, github, radicle, ours]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td data-label="GitHub">{github}</td>
                  <td data-label="Radicle">{radicle}</td>
                  <td data-label="GitCommons" className="ours">
                    {ours}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="fineprint">
          GitHub is a trademark of GitHub, Inc. GitCommons is independent and not affiliated with
          GitHub, the Git project or Radicle.
        </p>
      </div>
    </section>
  );
}

const stages = [
  {
    when: "Now",
    title: "Working prototype",
    text: "Browse public projects, save a branch offline or serve it to peers. Send patches, review revisions and accept changes into a GitCommons branch. Join a Bitsocial discussion or open a project from a Radicle seed.",
  },
  {
    when: "Next",
    title: "From feedback to a shipped fix",
    text: "Connect issues, patches, reviews and releases. Help maintainers handle contributions alongside their existing Git workflow and let contributors follow what happens next.",
    plan: "docs/product-plan.md",
  },
  {
    when: "Then",
    title: "Profiles and discovery",
    text: "Bitsocial accounts shared with Seedit are in beta. Show projects and contributions, follow developers and find work through search and topics.",
  },
  {
    when: "Later",
    title: "Full collaboration on Radicle",
    text: "Open issues, comment and send patches to Radicle from the browser through a bridge or your own node.",
  },
  {
    when: "Later",
    title: "A market for CI",
    text: "Competing CI runners over public RPC, with signed results, reproducible builds and policies such as “two independent runners must agree”.",
  },
  {
    when: "Later",
    title: "Funded issues and agent bounties",
    text: "Anyone can fund an issue. The money waits in an escrow and goes to whoever writes the fix the maintainers merge, a person or an AI agent, with a refund if nothing lands in time. Signed merges decide the payout, not a platform.",
    plan: "funded-issues.md",
  },
  {
    when: "Later",
    title: "Sponsors and grants",
    text: "Tips and grants that fund maintainers, seeding and CI for the commons, on Bitsocial’s financial rails.",
  },
];

export function Roadmap() {
  return (
    <section className="l-section roadmap" id="roadmap" aria-labelledby="roadmap-title">
      <div className="wrap roadmap-grid">
        <div className="l-copy sticky">
          <h2 id="roadmap-title">Where GitCommons is going</h2>
          <p className="l-lead">
            GitCommons is the developer client in{" "}
            <a href="https://bitsocial.net/#master-plan-phase-5">
              Phase 5 of the Bitsocial master plan
            </a>
            . Each stage ships when the network underneath it is ready.
          </p>
        </div>
        <ol className="timeline">
          {stages.map((stage, i) => (
            <li key={stage.title} className={i === 0 ? "current" : undefined}>
              <span className="when">{stage.when}</span>
              <div>
                <h3>{stage.title}</h3>
                <p>{stage.text}</p>
                {stage.plan && (
                  <p>
                    <a href={`https://github.com/bitsocialnet/gitcommons/blob/master/${stage.plan}`}>
                      Read the plan
                    </a>
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const questions: [string, ReactNode][] = [
  [
    "Where do the public projects come from?",
    "The site packages public Git branches from GitHub at build time. It chooses the revision and signs each snapshot. That signature identifies the snapshot and does not verify the authors. Open the source link to compare the commit with upstream.",
  ],
  [
    "How do I send a change?",
    "Choose Patches, edit a file or suggest a translation, then choose Preview changes and Submit patch. Your browser keeps the signed patch and shares it with inbox peers while GitCommons is open. The inbox icon shows new replies. Keep the tab open until a peer has a copy.",
  ],
  [
    "Who can accept patches?",
    "On a signed GitCommons branch, the publisher connects the project inbox to review and accept patches. A public mirror can name a maintainer for a separate GitCommons branch. If it has none, anyone can still apply a patch to a personal fork. Neither action pushes to GitHub.",
  ],
  [
    "Do I need to run a server?",
    "No. GitCommons is a static web app. Repositories live in your browser and travel directly between peers. A seeder is optional and only keeps a copy reachable while your browser is closed.",
  ],
  [
    "What happens when I close the tab?",
    "Saved branches and patches stay in this browser while its storage is available. Connected inboxes resume when you reopen GitCommons. For people who are online at different times, another browser or a standalone patch seeder needs to keep a copy.",
  ],
  [
    "Can I keep my project on GitHub?",
    "Yes. Import a branch as a Git bundle and keep pushing to GitHub as usual. Import a newer bundle to update it. A bundle contains Git history and files. Issues, pull requests and release downloads stay on GitHub.",
  ],
  [
    "Do I need a token or a wallet?",
    "No. Creating, sharing and discussing code needs no token, wallet or payment. GitCommons uses Git, WebRTC and Bitsocial’s peer-to-peer network.",
  ],
  [
    "How does GitCommons relate to Radicle?",
    "Radicle pioneered peer-to-peer Git collaboration, and GitCommons works with it rather than replacing it. GitCommons reads repositories straight from public Radicle seeds, so you can browse code, issues and patches and copy a repository without installing anything. It adds what Radicle leaves out: Bitsocial’s communities, profiles and discovery around every project.",
  ],
  [
    "Can I use my Seedit account?",
    "Yes. GitCommons and Seedit use the same Bitsocial account standard and the same default service, so one email and password open the same key and profile in both. The service keeps only an encrypted copy of your key. Download the key to keep access without it. Accounts are in beta.",
  ],
  [
    "Is it ready for my project?",
    "Not for anything you cannot afford to lose. GitCommons is a prototype. Keep your usual remote, download Git bundles as backups and store your signing key backup somewhere safe.",
  ],
  [
    "Who owns GitCommons?",
    <>
      No one. It is free software under GPL-3.0-or-later, developed in the open by the Bitsocial
      project. Anyone can host the app or{" "}
      <a href="https://github.com/bitsocialnet/gitcommons">read and fork the source</a>.
    </>,
  ],
];

export function Faq() {
  return (
    <section className="l-section faq" id="faq" aria-labelledby="faq-title">
      <div className="wrap faq-grid">
        <h2 id="faq-title">Questions</h2>
        <div className="faq-list">
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
