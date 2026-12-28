import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import type { BaccaratView } from "../../shared/baccarat";
import type { BlackjackView } from "../../shared/blackjack";
import type { FloorCounts, PlayerSummary } from "../../shared/games";
import type { PaiGowView } from "../../shared/paigow";
import { socket } from "./socket";

/** Send an event and wait for the server's reply. Resolves to an error message or null. */
export function emitAck(event: string, ...args: unknown[]): Promise<string | null> {
  return new Promise((resolve) => {
    socket.timeout(5000).emit(event, ...args, (err: Error | null, res?: { error?: string }) => {
      resolve(err ? "No response from the server" : (res?.error ?? null));
    });
  });
}

/** A table state plus when it arrived, so countdowns can tick locally. */
export interface TableSnapshot {
  view: BlackjackView;
  receivedAt: number;
}

/**
 * Watch a table live (spectating). Watching never counts you as in the room;
 * only taking a seat does.
 */
export function useTableWatch(gameId: string) {
  const [snap, setSnap] = useState<TableSnapshot | null>(null);

  useEffect(() => {
    const watch = () => socket.emit("table:watch", gameId);
    const onState = (view: BlackjackView) => setSnap({ view, receivedAt: performance.now() });

    socket.on("bj:state", onState);
    socket.on("connect", watch); // re-watch after reconnects (e.g. after logging in)
    if (socket.connected) watch();

    return () => {
      socket.emit("table:unwatch", gameId);
      socket.off("bj:state", onState);
      socket.off("connect", watch);
    };
  }, [gameId]);

  return snap;
}

/** A Pai Gow table state plus when it arrived, so the deal and countdowns can run locally. */
export interface PaiGowSnapshot {
  view: PaiGowView;
  receivedAt: number;
}

/** Watch the Pai Gow table live (its state comes on its own event). */
export function usePaiGowWatch(gameId: string) {
  const [snap, setSnap] = useState<PaiGowSnapshot | null>(null);

  useEffect(() => {
    const watch = () => socket.emit("table:watch", gameId);
    const onState = (view: PaiGowView) => setSnap({ view, receivedAt: performance.now() });
    socket.on("pg:state", onState);
    socket.on("connect", watch);
    if (socket.connected) watch();

    return () => {
      socket.emit("table:unwatch", gameId);
      socket.off("pg:state", onState);
      socket.off("connect", watch);
    };
  }, [gameId]);

  return snap;
}

/** A Baccarat table state plus when it arrived. */
export interface BaccaratSnapshot {
  view: BaccaratView;
  receivedAt: number;
}

/** Watch the Baccarat table live (its state comes on its own event). */
export function useBaccaratWatch(gameId: string) {
  const [snap, setSnap] = useState<BaccaratSnapshot | null>(null);

  useEffect(() => {
    const watch = () => socket.emit("table:watch", gameId);
    const onState = (view: BaccaratView) => setSnap({ view, receivedAt: performance.now() });
    socket.on("bac:state", onState);
    socket.on("connect", watch);
    if (socket.connected) watch();

    return () => {
      socket.emit("table:unwatch", gameId);
      socket.off("bac:state", onState);
      socket.off("connect", watch);
    };
  }, [gameId]);

  return snap;
}

// Leaving is deferred a tick so React's dev-mode double-mount (unmount + instant
// remount) doesn't make you leave and rejoin, which would stand your hands mid-round.
let pendingLeave: ReturnType<typeof setTimeout> | null = null;

/**
 * Being on a table's play page = being seated: take a seat on arrival (and again
 * after any reconnect), give it up on leaving the page. If the seat is refused,
 * go back to the room page with the reason.
 */
export function useTakeSeat(gameId: string, onArrive?: () => void) {
  const navigate = useNavigate();
  useEffect(() => {
    if (pendingLeave) clearTimeout(pendingLeave);
    pendingLeave = null;
    onArrive?.();

    const sit = async () => {
      const err = await emitAck("table:sit", gameId);
      if (err) navigate(`/table/${gameId}`, { replace: true, state: { error: err } });
    };
    socket.on("connect", sit);
    if (socket.connected) sit();

    return () => {
      socket.off("connect", sit);
      pendingLeave = setTimeout(() => socket.emit("table:leave"), 0);
    };
    // onArrive is a one-off on arrival, not something to re-run for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, navigate]);
}

/** Seconds left on a table timer, ticking locally between server updates. */
export function useCountdown(snap: TableSnapshot | null) {
  const [now, setNow] = useState(() => performance.now());
  const timer = snap?.view.timer;

  useEffect(() => {
    if (!timer) return;
    const id = setInterval(() => setNow(performance.now()), 200);
    return () => clearInterval(id);
  }, [timer]);

  if (!snap || !timer) return null;
  const remainingMs = Math.max(0, timer.remainingMs - (now - snap.receivedAt));
  return { seconds: Math.ceil(remainingMs / 1000), fraction: remainingMs / timer.totalMs };
}

/** Live number of seated players at each table. */
export function useFloorCounts() {
  const [counts, setCounts] = useState<Partial<FloorCounts>>({});
  useEffect(() => {
    socket.on("floor:counts", setCounts);
    return () => void socket.off("floor:counts", setCounts);
  }, []);
  return counts;
}

/** Live list of logged-in players anywhere on the site. */
export function useOnlinePlayers() {
  const [players, setPlayers] = useState<PlayerSummary[]>([]);
  useEffect(() => {
    socket.on("floor:online", setPlayers);
    return () => void socket.off("floor:online", setPlayers);
  }, []);
  return players;
}
