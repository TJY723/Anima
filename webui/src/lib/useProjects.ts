import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { localDate } from "./deadlines";
import type { Project } from "./personal";

// Refetch on return to pick up handoffs from another client, even across midnight.
export function useProjects(enabled = true) {
  const [rows, setRows] = useState<Project[]>();
  const [today, setToday] = useState(localDate);
  const [error, setError] = useState("");
  const lastRequest = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++lastRequest.current;
    setToday(localDate());
    try {
      const list = await api.get<Project[]>("/projects", { include_tasks: "true" });
      if (seq === lastRequest.current) {
        setRows(list);
        setError("");
      }
    } catch (e) {
      if (seq === lastRequest.current) setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const tick = () => {
      if (!document.hidden) void refresh();
    };
    const timer = window.setInterval(tick, 30000);
    window.addEventListener("focus", tick);
    return () => {
      ++lastRequest.current;
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [refresh, enabled]);
  return { rows, today, error, refresh };
}
