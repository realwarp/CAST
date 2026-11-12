import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Minimal async-data hook: loading/error/data plus a reload function.
 * Guards against setState after unmount and after a newer call started.
 */
export function useAsync<T>(
  fn: () => Promise<T>,
  deps: unknown[],
): { data: T | null; loading: boolean; error: Error | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);
  const runRef = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    const run = ++runRef.current;
    setLoading(true);
    setError(null);
    fnRef
      .current()
      .then((result) => {
        if (runRef.current !== run) return;
        setData(result);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (runRef.current !== run) return;
        setError(err instanceof Error ? err : new Error(String(err)));
        setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, reload };
}

/** Copy text to the clipboard, best-effort (used for hashes). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Poll `fn` on an interval while `active` is true, stopping on unmount or when
 * it goes false. Used for watching a scan run settle.
 */
export function usePoll(
  fn: () => void,
  deps: unknown[],
  active: boolean,
  intervalMs = 1000,
): void {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => fnRef.current(), intervalMs);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, active, intervalMs]);
}
