// Crawler files for the public site. The page's own tags and structured data live in index.html.
export const SITE_URL = "https://gitcommons.org/";
export const SHARE_IMAGE = "gitcommons-share.png";

const repo = "https://github.com/bitsocialnet/gitcommons";
const doc = (file) => `${repo}/blob/master/${file}`;

export const robotsTxt = () => `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`;

// Hash routes (#/owner/repo, #/rad/...) are client-side views of browser storage and live
// networks, so the home page is the only crawlable URL.
export const sitemapXml = (lastmod) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE_URL}</loc>
    <lastmod>${lastmod}</lastmod>
  </url>
</urlset>
`;

export const llmsTxt = () => `# GitCommons

> GitCommons is a free, open source GitHub alternative that no company owns. It runs in the browser: Git repositories are created, signed and copied peer to peer, any Radicle repository can be browsed and copied from public seeds, and each project's community lives on Bitsocial. It is a working prototype, licensed GPL-3.0-or-later.

GitCommons combines two open networks: Radicle for code collaboration and Bitsocial for profiles, discussions and communities. The app at ${SITE_URL} is a single page; its views of repositories are client-side routes, not separate documents.

## Site

- [Home](${SITE_URL}): What GitCommons is, why it exists, how it works, how it compares with GitHub and Radicle, and the roadmap.

## Source and documents

- [Source code](${repo}): The app, its tests and its documentation.
- [README](${doc("README.md")}): How to run the prototype, create and share repositories, explore and star projects, choose services and sign in with a Bitsocial account.
- [Product plan](${doc("docs/product-plan.md")}): What works today, the order of work and the launch criteria.
- [Launch notes](${doc("docs/launch.md")}): What is missing, similar projects and answers to common questions.
- [Discovery and providers](${doc("docs/discovery-and-providers.md")}): Stars, follows, feeds, search and CI through services anyone can replace.
- [Architecture brief](${doc("architecture-brief.md")}): Project pages, identity, discussions, issues, CI and the prototype's scope.
- [Radicle research](${doc("radicle-research.md")}): Radicle's peer-to-peer design, Collaborative Objects, CI broker and the social layer it lacks.
- [Master plan context](${doc("master-plan-context.md")}): The Bitsocial master plan phases and protocol pieces GitCommons depends on.
- [Funded issues plan](${doc("funded-issues.md")}): Paying for issues through escrows released by signed merges, including to AI agents.

## Related

- [Bitsocial](https://bitsocial.net/): The peer-to-peer social network GitCommons uses for communities and accounts.
- [Radicle](https://radicle.dev/): The peer-to-peer code collaboration stack GitCommons reads from.
`;
