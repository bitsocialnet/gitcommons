// Keep the public catalog, browser build and headless inbox peer in agreement.
export const pilots = ["bitsocialnet/gitcommons", "bitsocialnet/5chan", "bitsocialnet/seedit"];

// Only public Ed25519 keys belong in the client. Snapshot download keys
// never confer merge rights, even on a build made from the same checkout.
export function maintainerKeys(value = process.env.GITCOMMONS_MAINTAINERS) {
  if (!value) return {};
  const invalid = new Error(
    "GITCOMMONS_MAINTAINERS must map public projects to Ed25519 public keys.",
  );
  let keys;
  try {
    keys = JSON.parse(value);
  } catch {
    throw invalid;
  }
  if (
    !keys ||
    typeof keys !== "object" ||
    Array.isArray(keys) ||
    Object.entries(keys).some(
      ([repo, key]) =>
        !pilots.includes(repo) || typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key),
    )
  )
    throw invalid;
  return keys;
}
