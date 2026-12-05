import { useSyncExternalStore } from "react";
import { io } from "socket.io-client";
import type { SessionInfo } from "../../shared/games";

/**
 * A random id for this browser, so a guest keeps the same seat and name across
 * refreshes. Ignored by the server once you're logged in.
 */
function guestId() {
  const KEY = "gambler_guest_id";
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY, id);
  }
  return id;
}

// Connects to the same origin; Vite proxies /socket.io to the server in dev.
export const socket = io({ autoConnect: false, withCredentials: true, auth: { guestId: guestId() } });

// ---- Who the server says we are (logged-in user or guest) ----
let session: SessionInfo | null = null;
const listeners = new Set<() => void>();

socket.on("session", (s: SessionInfo) => {
  session = s;
  listeners.forEach((l) => l());
});

/** This connection's player id (negative for guests), or null until connected. */
export function useSession() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => session,
  );
}
