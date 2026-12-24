'use client';

import { useEffect, useRef } from 'react';

export function useVisibilityPolling(
  callback: () => Promise<number | void> | void,
  options: {
    enabled: boolean;
    intervalMs?: number;
  }
): void {
  const { enabled, intervalMs = 5000 } = options;
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const scheduleNext = (delayMs: number) => {
      clearTimer();
      if (cancelled || document.visibilityState === 'hidden') {
        return;
      }
      timer = setTimeout(() => {
        void runTick();
      }, delayMs);
    };

    const runTick = async () => {
      if (cancelled || document.visibilityState === 'hidden') {
        return;
      }
      let nextDelay = intervalMs;
      try {
        const retryAfterMs = await callbackRef.current();
        if (typeof retryAfterMs === 'number' && retryAfterMs > nextDelay) {
          nextDelay = retryAfterMs;
        }
      } finally {
        scheduleNext(nextDelay);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearTimer();
      } else {
        void runTick();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    scheduleNext(intervalMs);

    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, intervalMs]);
}
