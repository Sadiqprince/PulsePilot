import { useCallback, useEffect, useState } from "react";

/**
 * Shared polling hook.
 *
 * Polls only while the browser tab is visible, refreshes once when the user
 * returns to the tab, and exposes a manual refresh trigger for page controls.
 */
export function useAutoRefresh(intervalMs = 15000, initial = true) {
  const [enabled, setEnabled] = useState(initial);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;

    let intervalId: number | undefined;

    const stopPolling = () => {
      if (intervalId !== undefined) {
        window.clearInterval(intervalId);
        intervalId = undefined;
      }
    };

    const startPolling = () => {
      stopPolling();
      if (document.visibilityState !== "visible") return;

      intervalId = window.setInterval(() => {
        if (document.visibilityState === "visible") {
          setTick((value) => value + 1);
        }
      }, intervalMs);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        setTick((value) => value + 1);
        startPolling();
      } else {
        stopPolling();
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [enabled, intervalMs]);

  const refreshNow = useCallback(() => {
    setTick((value) => value + 1);
  }, []);

  return { enabled, setEnabled, tick, refreshNow, intervalMs };
}
