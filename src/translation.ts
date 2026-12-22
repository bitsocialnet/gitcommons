// The pilot apps use flat, formatted JSON. Round-trip the whole document
// before offering a form so one edit cannot rewrite unrelated lines.
export function translationStrings(text: string): Record<string, string> {
  const error = "This file needs the source editor.";
  let strings;
  try {
    strings = JSON.parse(text);
  } catch {
    throw new Error(error);
  }
  if (
    !strings ||
    Array.isArray(strings) ||
    typeof strings !== "object" ||
    JSON.stringify(strings, null, 2) + "\n" !== text ||
    !Object.values(strings).every((value) => typeof value === "string")
  )
    throw new Error(error);
  return strings;
}

function placeholders(text: string) {
  // Words and interpolation variables can move between languages. Keep the
  // tag order intact, including nested tags and labels such as <IP>.
  const tokens = (text.match(/\{\{[^{}]+\}\}/g) ?? []).sort();
  const tags = text.match(/<\/?[\w-]+\s*\/?>/g) ?? [];
  return JSON.stringify([tokens, tags]);
}

export function replacePhrase(strings: Record<string, string>, key: string, value: string) {
  if (!Object.hasOwn(strings, key)) throw new Error("Choose an existing phrase.");
  if (!value.trim()) throw new Error("Enter a translation.");
  if (placeholders(strings[key]) !== placeholders(value))
    throw new Error("Keep the original placeholders and formatting tags.");
  return JSON.stringify({ ...strings, [key]: value }, null, 2) + "\n";
}
