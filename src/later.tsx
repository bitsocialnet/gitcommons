import React, { useEffect, useState, type ComponentType, type ReactNode } from "react";

/** Shown where a part of the app could not be downloaded. */
export function LoadFailed({ what, retry }: { what: string; retry: () => void }) {
  return (
    <p role="alert" className="notice">
      {what} could not load. Check your connection. If GitCommons was just updated, reload the page.{" "}
      <button type="button" onClick={retry}>
        Try again
      </button>{" "}
      <button type="button" onClick={() => location.reload()}>
        Reload
      </button>
    </p>
  );
}

/**
 * A part of the app that downloads when it is first needed. React.lazy remembers a failed download
 * for as long as the page is open and passes the error up. This keeps the failure in its own place
 * and lets people try again.
 */
export function later<P extends object>(load: () => Promise<ComponentType<P>>, what: string) {
  let Part: ComponentType<P> | undefined;
  return function Later({
    loading = null,
    failed,
    ...props
  }: P & { loading?: ReactNode; failed?: (retry: () => void) => ReactNode }) {
    const [error, setError] = useState(false);
    const [, loaded] = useState(false);
    useEffect(() => {
      if (Part || error) return;
      let active = true;
      load().then(
        (part) => {
          Part = part;
          if (active) loaded(true);
        },
        () => active && setError(true),
      );
      return () => {
        active = false;
      };
    }, [error]);
    if (Part) return <Part {...(props as unknown as P)} />;
    if (!error) return loading;
    const retry = () => setError(false);
    return failed ? failed(retry) : <LoadFailed what={what} retry={retry} />;
  };
}
