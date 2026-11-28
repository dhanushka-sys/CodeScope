"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type GitHubSession =
  | { status: "checking" | "disconnected" | "unavailable" }
  | { status: "connected"; access: "account" | "installation"; profile: { login: string; avatarUrl: string | null } | null };

const channelName = "codescope-github-session";

// Other tabs receive only a cue to recheck their own signed session.
export function notifyGitHubSessionChanged() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage("refresh");
  channel.close();
}

export function useGitHubSession() {
  const [session, setSession] = useState<GitHubSession>({ status: "checking" });
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const response = await fetch("/api/github/session", { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Session unavailable");
      const data = await response.json();
      if (typeof data?.connected !== "boolean") throw new Error("Invalid session");
      if (controller.signal.aborted) return;
      if (data.connected) {
        const profile = typeof data.profile?.login === "string" ? {
          login: data.profile.login,
          avatarUrl: typeof data.profile.avatarUrl === "string" ? data.profile.avatarUrl : null,
        } : null;
        setSession({ status: "connected", access: data.access === "account" ? "account" : "installation", profile });
      } else {
        setSession({ status: "disconnected" });
      }
    } catch {
      if (!controller.signal.aborted) setSession({ status: "unavailable" });
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onVisible = () => { if (!document.hidden) void refresh(); };
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) void refresh(); };
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(channelName);
    channel?.addEventListener("message", refresh);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      pending.current?.abort();
      channel?.close();
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [refresh]);

  return { session, refresh };
}
