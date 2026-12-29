import { useCallback, useRef, useState } from "react";

type WakeUpStatus = "idle" | "waking" | "ready" | "failed";

interface UseServerWakeUpOptions {
  healthUrl: string;
  maxWaitMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
}

interface UseServerWakeUpResult {
  status: WakeUpStatus;
  attempt: number;
  elapsedMs: number;
  wake: () => Promise<boolean>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useServerWakeUp({
  healthUrl,
  maxWaitMs = 75_000,
  baseDelayMs = 2000,
  maxDelayMs = 8000,
  timeoutMs = 8000,
}: UseServerWakeUpOptions): UseServerWakeUpResult {
  const [status, setStatus] = useState<WakeUpStatus>("idle");
  const [attempt, setAttempt] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const isRunning = useRef(false);

  const wake = useCallback(async (): Promise<boolean> => {
    if (isRunning.current) return false;
    isRunning.current = true;

    const start = Date.now();
    const deadline = start + maxWaitMs;

    setStatus("waking");
    setAttempt(0);
    setElapsedMs(0);

    // Tick every second so the UI timer/progress stay smooth
    const ticker = setInterval(() => setElapsedMs(Date.now() - start), 1000);
    let finalAttemptUsed = false;

    try {
      for (let i = 1; Date.now() < deadline; i++) {
        setAttempt(i);

        const controller = new AbortController();
        const remaining = deadline - Date.now();
        const timer = setTimeout(
          () => controller.abort(),
          Math.min(timeoutMs, remaining),
        );

        try {
          const res = await fetch(healthUrl, {
            signal: controller.signal,
            cache: "no-store",
          });
          if (res.ok && Date.now() <= deadline) {
            setStatus("ready");
            return true;
          }
          // Non-2xx responses can happen while the server is starting.
        } catch (err) {
          if (err instanceof TypeError && !navigator.onLine) {
            setStatus("failed");
            return false;
          }
        } finally {
          clearTimeout(timer);
        }

        // Backoff: 2s, 4s, 8s, 8s, 8s... (capped)
        const delay = Math.min(baseDelayMs * 2 ** (i - 1), maxDelayMs);
        const remainingForNextDelay = deadline - Date.now();
        if (delay < remainingForNextDelay) {
          await sleep(delay);
        } else if (remainingForNextDelay > 0 && !finalAttemptUsed) {
          finalAttemptUsed = true;
        } else {
          break;
        }
      }

      setStatus("failed");
      return false;
    } finally {
      clearInterval(ticker);
      setElapsedMs(Date.now() - start);
      isRunning.current = false;
    }
  }, [healthUrl, maxWaitMs, baseDelayMs, maxDelayMs, timeoutMs]);

  return { status, attempt, elapsedMs, wake };
}
