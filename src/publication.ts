import { isCid, isCommunity } from "./project.ts";

export function publication(
  address: string,
  parent: string | undefined,
  title: string,
  text: string,
) {
  if (!isCommunity(address) || (parent !== undefined && !isCid(parent))) return;
  const content = text.trim();
  if (!content || (!parent && !title.trim())) return;
  return {
    communityAddress: address,
    content,
    ...(parent ? { parentCid: parent, postCid: parent } : { title: title.trim() }),
  };
}

export function challengeUrl(value: string, author: string, origin: string) {
  try {
    if (!author && value.includes("{userAddress}")) return;
    const url = new URL(value.replaceAll("{userAddress}", encodeURIComponent(author)));
    if (url.protocol === "https:" && url.origin !== origin && !url.username && !url.password)
      return url;
  } catch {
    /* Unknown providers are never loaded automatically. */
  }
}

export function frameAnswers(
  event: MessageEvent,
  frame: Window | null | undefined,
  url: URL,
): string[] | undefined {
  const session = url.pathname.match(/\/iframe\/([^/]+)/)?.[1];
  const data = event.data;
  if (
    !frame ||
    event.source !== frame ||
    event.origin !== url.origin ||
    !session ||
    data?.sessionId !== session ||
    data?.type !== "challengeAnswer" ||
    !Array.isArray(data.challengeAnswers) ||
    !data.challengeAnswers.every((a: unknown) => typeof a === "string")
  )
    return;
  return data.challengeAnswers.length ? data.challengeAnswers : [""];
}
