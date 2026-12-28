import type { ReactNode } from "react";
import {
  ArrowRight,
  Check,
  Fingerprint,
  Minus,
  PackageOpen,
  RadioTower,
  ShieldCheck,
} from "lucide-react";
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
                <a href="#/explore">Explore Radicle</a>.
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
      </div>
    </section>
  );
}

const steps = [
  {
    name: "Create",
    text: "Start a repository in your browser, bring one from GitHub, or copy any Radicle repository. Every commit is a real Git object saved on your device.",
    link: ["#/new", "New repository"],
  },
  {
    name: "Share",
    text: "Send an invite. Peers copy the full history straight from your browser over WebRTC, then follow every signed update you publish.",
    link: ["#/join", "Get from a peer"],
  },
  {
    name: "Contribute",
    text: "Edit a file, preview the diff and submit a signed patch. Maintainers can request changes or accept it as a Git commit, and their reply comes back to you.",
  },
  {
    name: "Discuss",
    text: "Talk in the project’s Bitsocial community, from GitCommons or any other Bitsocial client.",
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
    text: "Your browser checks the publisher’s signature and the Git history before it replaces your copy.",
  },
  {
    icon: Fingerprint,
    title: "Your key is your identity",
    text: "Start without signing up. Save your key as an encrypted file, or keep an encrypted copy with an optional account that you can leave at any time.",
  },
  {
    icon: RadioTower,
    title: "Online without us",
    text: "Share from an open tab, or run the headless seeder on any machine with one command. Anyone can seed.",
  },
  {
    icon: PackageOpen,
    title: "Take your code with you",
    text: "Save a project offline, or download it as a Git bundle and clone it with ordinary Git.",
  },
];

export function Guarantees() {
  return (
    <section className="l-section guarantees" id="trust" aria-labelledby="trust-title">
      <div className="wrap guarantees-grid">
        <div className="l-copy sticky">
          <h2 id="trust-title">Keep a copy you can use on your own.</h2>
          <p className="l-lead">
            Your browser can hold the entire history of a branch. You choose when to share it and
            where to keep a backup.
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
const Soon = ({ children }: { children: ReactNode }) => (
  <span>
    <span className="soon">Planned</span> {children}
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
    "Explore, private stars and an activity feed. Shared profiles are in beta.",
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
    text: "Read public projects and Radicle repositories, star them and follow their activity. Send a patch from the browser, review revisions and accept them as Git commits.",
  },
  {
    when: "Next",
    title: "Push with ordinary Git",
    text: "An open source Git host that anyone can run, so git push and git clone work and a project stays online after you close the tab. The host never gets your publishing key.",
  },
  {
    when: "Then",
    title: "Stars and follows you can share",
    text: "Publish signed stars from your profile, follow developers and see which projects they star. No central list decides what you find.",
  },
  {
    when: "Later",
    title: "Search, feeds and CI from any provider",
    text: "Competing services that you pick in settings, with signed CI results and no default you cannot replace.",
  },
  {
    when: "Later",
    title: "Funded issues",
    text: "Anyone can fund an issue. The money waits in an escrow for whoever writes the fix the maintainers merge, a person or an AI agent.",
    plan: "funded-issues.md",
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
          <p>
            <a href="https://github.com/bitsocialnet/gitcommons/blob/master/docs/product-plan.md">
              Read the full plan
            </a>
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
    "Is it ready for my project?",
    "Not for anything you cannot afford to lose. GitCommons is a prototype. Keep your usual remote, download Git bundles as backups and store your signing key backup somewhere safe.",
  ],
  [
    "Can I keep my project on GitHub?",
    "Yes. Import a branch as a Git bundle and keep pushing to GitHub as usual. Import a newer bundle to update it. Issues, pull requests and release downloads stay on GitHub.",
  ],
  [
    "What happens when I close the tab?",
    "Your saved branches and patches stay in this browser. Other people can reach them only while a tab, a peer or a standalone seeder keeps a copy online. A Git host that solves this is next on the roadmap.",
  ],
  [
    "Who can accept my patch?",
    "The publisher of a signed GitCommons branch. The public projects on this site are snapshots of GitHub branches, so someone there still has to carry an accepted patch upstream. You can always apply a patch to your own fork.",
  ],
  [
    "Can other people see my stars?",
    "No. Stars stay in your browser and are not counted. Public counts are easy to fake with free keys, so shared stars will start with the people you follow.",
  ],
  [
    "How does GitCommons relate to Radicle?",
    "Radicle pioneered peer-to-peer Git collaboration, and GitCommons works with it. You can read code, issues and patches from public Radicle seeds and copy a repository without installing anything. Writing to Radicle still needs a Radicle node.",
  ],
  [
    "Do I need a token or a wallet?",
    "No. Creating, sharing and discussing code needs no token, wallet or payment.",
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
