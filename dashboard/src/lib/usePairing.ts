import { useCallback, useEffect, useRef, useState } from "react";
import { pairNew, pairStatus } from "./api";
import type { PairNewResponse } from "../types";

interface Options {
  autoStart?: boolean;
  onPaired: (userId: string, token: string) => void;
}

export function usePairing({ autoStart = false, onPaired }: Options) {
  const [data, setData] = useState<PairNewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paired, setPaired] = useState(false);

  const onPairedRef = useRef(onPaired);
  const startedRef = useRef(false);
  onPairedRef.current = onPaired;

  const create = useCallback(async () => {
    setBusy(true);
    setError(null);
    setPaired(false);
    try {
      const next = await pairNew();
      setData(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!autoStart || startedRef.current) return;
    startedRef.current = true;
    void create();
  }, [autoStart, create]);

  useEffect(() => {
    if (!data || paired) return;

    let cancelled = false;
    const poll = async () => {
      try {
        const status = await pairStatus(data.code);
        if (
          !cancelled &&
          status.paired &&
          status.user_id &&
          status.token
        ) {
          setPaired(true);
          onPairedRef.current(status.user_id, status.token);
        }
      } catch {
        // A transient network error should not stop the poll.
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 2000);
    void poll();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [data, paired]);

  const reset = useCallback(() => {
    setData(null);
    setError(null);
    setPaired(false);
    startedRef.current = false;
  }, []);

  return { data, error, busy, paired, create, reset };
}
