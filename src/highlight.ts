import hljs from "highlight.js/lib/common";
import clojure from "highlight.js/lib/languages/clojure";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import elixir from "highlight.js/lib/languages/elixir";
import haskell from "highlight.js/lib/languages/haskell";
import nix from "highlight.js/lib/languages/nix";

for (const [name, language] of Object.entries({ clojure, dockerfile, elixir, haskell, nix }))
  hljs.registerLanguage(name, language);

/** The language of a path, from its name or extension. Never guesses from the contents. */
export function languageOf(path: string) {
  const name = path.split("/").at(-1)!.toLowerCase();
  const special: Record<string, string> = {
    "cmakelists.txt": "",
    ".gitignore": "",
    "yarn.lock": "yaml",
  };
  const key = special[name] ?? (name.includes(".") ? name.split(".").at(-1)! : name);
  return key && hljs.getLanguage(key) ? key : undefined;
}

/** Escaped HTML with token classes, or undefined for a language it does not know. */
export function highlight(text: string, path: string) {
  const language = languageOf(path);
  return language && hljs.highlight(text, { language, ignoreIllegals: true }).value;
}
