import type { Resource } from "./types.ts";
import React, { useEffect, useState } from "react";

export function useResource<T>(
  load: (key: string, signal: AbortSignal) => Promise<T>,
  key: string,
): Resource<T> {
  const [result, setResult] = useState<Omit<Resource<T>, "retry"> & { key: string }>({
    key,
    loading: true,
  });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    load(key, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult((prev) => ({
            ...(prev.key === key ? prev : {}),
            key,
            loading: false,
            error: error.message,
          }));
      });
    return () => controller.abort();
  }, [load, key, revision]);
  const state = result.key === key ? result : { loading: true };
  const retry = () => {
    setResult((prev) => ({ key, data: prev.key === key ? prev.data : undefined, loading: true }));
    setRevision((n) => n + 1);
  };
  return { ...state, retry };
}

export function Notice({ resource, loading }: { resource: Resource<unknown>; loading?: string }) {
  if (resource.error)
    return (
      <p role="alert" className="notice">
        {resource.error} <button onClick={resource.retry}>Try again</button>
      </p>
    );
  return (
    <p role="status" className="notice">
      {loading}
    </p>
  );
}
