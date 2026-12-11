import { useEffect, useState } from "react";

export function useAutoRefresh(intervalMs = 15000, initial = true) {
  const [enabled, setEnabled] = useState(initial);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setTick((t) => t + 1), intervalMs);
    return () => window.clearInterval(id);
  }, [enabled, intervalMs]);

  const refreshNow = () => setTick((t) => t + 1);
  return { enabled, setEnabled, tick, refreshNow, intervalMs };
}
