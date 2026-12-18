import React, { useEffect, useRef, useState } from "react";
import { useAccount, usePublishComment } from "@bitsocial/bitsocial-react-hooks";
import { MessageSquarePlus } from "lucide-react";
import { isCid } from "./project.ts";
import { publication, challengeUrl, challengeDecline, frameAnswers } from "./publication.ts";

type QuestionsMap = Record<string, { challenge: string; type: string }>;
function ExternalChallenge({
  challenge,
  author,
  answer,
}: {
  challenge: string;
  author: string;
  answer: (values: string[]) => void;
}) {
  const url = challengeUrl(challenge, author, location.origin);
  const frame = useRef<HTMLIFrameElement>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!opened || !url) return;
    function receive(event: MessageEvent) {
      const values = frameAnswers(event, frame.current?.contentWindow, url!);
      if (values) answer(values);
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [opened, url, answer]);
  if (!url)
    return <p role="alert">This challenge URL is unsupported. Cancel to keep your draft.</p>;
  if (!opened)
    return (
      <>
        <p>
          Loading this challenge shares your IP address
          {challenge.includes("{userAddress}") ? " and public account address" : ""} with {url.host}
          .
        </p>
        <button type="button" className="subtle" onClick={() => setOpened(true)}>
          Load challenge
        </button>
      </>
    );
  return (
    <>
      <iframe
        src={url.href}
        ref={frame}
        title="Community challenge"
        referrerPolicy="no-referrer"
        sandbox="allow-forms allow-scripts allow-same-origin"
      />
      <button type="button" className="subtle" onClick={() => answer([""])}>
        I completed the challenge
      </button>
    </>
  );
}

function Questions({
  questions,
  author,
  send,
}: {
  questions: QuestionsMap;
  author: string;
  send: (values: Record<string, string>) => void;
}) {
  const entries = Object.entries(questions);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const index = entries.findIndex(([key]) => !Object.hasOwn(answers, key));
  const [key, question] = entries[index] || [];
  const [text, setText] = useState("");
  function answer(values: string[]) {
    const next = { ...answers };
    for (const [offset, value] of values.entries()) {
      if (entries[index + offset]) next[entries[index + offset][0]] = value;
    }
    if (Object.keys(next).length === entries.length) send(next);
    else {
      setText("");
      setAnswers(next);
    }
  }
  if (!question || !["text/plain", "image/png", "url/iframe"].includes(question.type))
    return (
      <p role="alert">Unsupported community challenge. Cancel to keep your draft and use Seedit.</p>
    );
  return (
    <div className="questions">
      <strong>
        Community challenge · {index + 1} of {entries.length}
      </strong>
      {question.type === "url/iframe" ? (
        <ExternalChallenge
          key={key}
          challenge={question.challenge}
          author={author}
          answer={answer}
        />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) answer([text]);
          }}
        >
          {question.type === "image/png" ? (
            <img alt="Community verification" src={"data:image/png;base64," + question.challenge} />
          ) : (
            <p>{question.challenge}</p>
          )}
          <input
            aria-label="Challenge answer"
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="primary" disabled={!text.trim()}>
            {index === entries.length - 1 ? "Submit answer" : "Next"}
          </button>
        </form>
      )}
    </div>
  );
}

export default function Composer({
  address,
  repo,
  parent,
  refresh,
  patch,
}: {
  patch?: { title: string; content: string };
  address: string;
  repo: string;
  parent?: string;
  refresh?: () => void;
}) {
  const account = useAccount();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState<{ cid: string | null; pending?: boolean } | null>(null);
  const [question, setQuestion] = useState<QuestionsMap | null>(null);
  const pending = useRef(false);
  const questionSeen = useRef(false);
  // Each submit is one attempt. Late rejections from an earlier attempt must not touch a newer one.
  const attempt = useRef(0);
  // External challenges receive the address of the account that started this attempt.
  const [publisher, setPublisher] = useState("");
  const draft = publication(address, parent, patch?.title ?? title, patch?.content ?? text);
  const author = account?.author?.address;
  function finish() {
    pending.current = false;
    setBusy(false);
    setQuestion(null);
  }
  function fail(error: Error) {
    if (!pending.current) return;
    finish();
    setMessage(error.message || "Could not send. Your draft is still here.");
  }
  function failAttempt(id: number) {
    return (error: Error) => {
      if (attempt.current === id) fail(error);
    };
  }
  const publish = usePublishComment({
    ...draft,
    onError(error, _, info) {
      if (info?.final !== false) fail(error);
    },
    async onChallenge(challenge) {
      if (!pending.current) return;
      questionSeen.current = true;
      setQuestion(challenge.challenges || {});
      setMessage("");
    },
    async onChallengeVerification(result, comment) {
      if (!pending.current) return;
      setQuestion(null);
      if (!result.challengeSuccess) {
        const declined = challengeDecline(result, questionSeen.current);
        if (declined) fail(new Error(declined));
        else setMessage("Please try the next challenge.");
        return;
      }
      finish();
      setTitle("");
      setText("");
      setMessage("");
      setOpen(false);
      const cid = result.commentUpdate?.cid || comment?.cid;
      setSuccess({ cid: isCid(cid) ? cid : null, pending: result.commentUpdate?.pendingApproval });
      refresh?.();
    },
  });
  const abandon = useRef<(() => Promise<void>) | null>(null);
  useEffect(
    () => () => {
      if (pending.current) {
        pending.current = false;
        void abandon.current?.().catch(() => {});
      }
    },
    [],
  );
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !author || pending.current || publish.state === "initializing") return;
    const id = ++attempt.current;
    pending.current = true;
    questionSeen.current = false;
    abandon.current = publish.abandonPublish;
    setPublisher(author);
    setBusy(true);
    setSuccess(null);
    setMessage("");
    publish.publishComment().catch(failAttempt(id));
  }
  async function stop() {
    if (!pending.current) return;
    finish();
    setMessage("Stopped waiting. Your draft is still here.");
    try {
      await abandon.current?.();
    } catch {
      setMessage("Unable to confirm cancellation. Check the discussion before retrying.");
    }
  }
  const label = patch ? "Submit to " + address : parent ? "Reply" : "New discussion";
  if (!open)
    return (
      <div className="compose-start">
        {(!patch || !success) && (
          <button className="primary" onClick={() => setOpen(true)}>
            <MessageSquarePlus size={16} />
            {label}
          </button>
        )}
        {success && (
          <p role="status">
            {success.pending
              ? "Submitted for approval."
              : "Community accepted your " + (parent ? "reply." : "discussion.")}
            {!parent && success.cid && !success.pending && (
              <a href={"#/" + repo + "/discussions/" + address + "/" + success.cid}>
                {" "}
                View discussion →
              </a>
            )}
          </p>
        )}
      </div>
    );
  return (
    <section className="compose" aria-label={label}>
      <small>
        Public post in <strong>{address}</strong> ·{" "}
        {author ? (
          <span title={author}>
            Local account {author.slice(0, 10)}…{author.slice(-5)}
          </span>
        ) : (
          "Loading local account…"
        )}
      </small>
      <form onSubmit={submit}>
        {!parent && !patch && (
          <input
            aria-label="Discussion title"
            placeholder="Discussion title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={busy}
            required
          />
        )}
        {patch ? (
          <p>
            This will publish the patch and title in a public discussion. Review the changes above
            before publishing.
          </p>
        ) : (
          <textarea
            aria-label={parent ? "Reply text" : "Discussion text"}
            placeholder={parent ? "Write a reply…" : "Start a discussion…"}
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={busy}
            required
          />
        )}
        {!busy && (
          <div>
            <button
              type="submit"
              className="primary"
              disabled={!draft || !author || publish.state === "initializing"}
            >
              {patch ? "Publish patch" : parent ? "Post reply" : "Publish discussion"}
            </button>
            <button type="button" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        )}
      </form>
      {busy &&
        (question && author !== publisher ? (
          <p role="alert">
            The active account changed during this challenge. Cancel to keep your draft.
          </p>
        ) : question ? (
          <Questions
            questions={question}
            author={publisher}
            send={(answers) => {
              setQuestion(null);
              publish.publishChallengeAnswers(answers).catch(failAttempt(attempt.current));
            }}
          />
        ) : (
          <small role="status">Waiting for the community…</small>
        ))}
      {busy && (
        <button type="button" onClick={stop}>
          Cancel
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
