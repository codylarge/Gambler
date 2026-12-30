import { parseCookie } from "cookie";
import { eq, sql } from "drizzle-orm";
import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import type { Action } from "../../shared/blackjack.js";
import { ENABLE_TEST_BOTS, GAMES, type FloorCounts, type GameId, type PlayerSummary, type SessionInfo } from "../../shared/games.js";
import { COOKIE_NAME, getUserById, verifySession } from "./auth.js";
import { db } from "./db/index.js";
import { users } from "./db/schema.js";
import { BaccaratTable } from "./tables/baccaratTable.js";
import { BlackjackTable } from "./tables/blackjackTable.js";
import { PaiGowTable } from "./tables/paiGowTable.js";

type Ack = (res: { error?: string }) => void;

export function setupRealtime(httpServer: HttpServer) {
  const io = new Server(httpServer);

  // Each browser that isn't logged in sends a random guest key (kept in localStorage),
  // so a guest keeps the same identity across refreshes. Guests get negative ids.
  const guestIds = new Map<string, number>();
  let nextGuestId = -1;

  // Identify who's connecting: a logged-in user (from the cookie) or a guest.
  io.use((socket, next) => {
    const cookies = parseCookie(socket.handshake.headers.cookie ?? "");
    const uid = verifySession(cookies[COOKIE_NAME]);
    const user = uid ? getUserById(uid) : undefined;
    socket.data.admin = !!user?.isAdmin;
    if (user) {
      socket.data.player = { id: user.id, username: user.username } satisfies PlayerSummary;
    } else {
      const raw = socket.handshake.auth?.guestId;
      const key = typeof raw === "string" && raw.length > 0 ? raw.slice(0, 64) : socket.id;
      let id = guestIds.get(key);
      if (id === undefined) guestIds.set(key, (id = nextGuestId--));
      socket.data.player = { id, username: "Guest", guest: true } satisfies PlayerSummary;
    }
    next();
  });

  // ---------- Tables ----------
  // One public table per game that has a multiplayer version so far.

  const tables = new Map<GameId, BlackjackTable | PaiGowTable | BaccaratTable>();

  /** Add each player's round result to their net total and tell their open tabs. */
  function applyResults(results: { userId: number; net: number }[]) {
    for (const { userId, net } of results) {
      if (userId < 0) continue; // guests aren't saved
      const row = db
        .update(users)
        .set({ netTotal: sql`${users.netTotal} + ${net}` })
        .where(eq(users.id, userId))
        .returning({ netTotal: users.netTotal })
        .get();
      if (row) io.to(`user:${userId}`).emit("me:update", { netTotal: row.netTotal });
    }
  }

  for (const id of ["free-bet", "trilux"] as const) {
    tables.set(
      id,
      new BlackjackTable(io, id, {
        onSettle: applyResults,
        onSeatsChanged: () => io.emit("floor:counts", floorCounts()),
      }),
    );
  }
  tables.set(
    "pai-gow",
    new PaiGowTable(io, "pai-gow", {
      onSettle: applyResults,
      onSeatsChanged: () => io.emit("floor:counts", floorCounts()),
    }),
  );
  tables.set(
    "baccarat",
    new BaccaratTable(io, "baccarat", {
      onSettle: applyResults,
      onSeatsChanged: () => io.emit("floor:counts", floorCounts()),
    }),
  );

  // ---------- Presence ----------

  function floorCounts(): FloorCounts {
    const counts = {} as FloorCounts;
    for (const g of GAMES) counts[g.id] = tables.get(g.id)?.players().length ?? 0;
    return counts;
  }

  function onlinePlayers(): PlayerSummary[] {
    const players = new Map<number, PlayerSummary>();
    for (const s of io.sockets.sockets.values()) {
      const p = s.data.player as PlayerSummary;
      if (!p.guest) players.set(p.id, p);
    }
    return [...players.values()];
  }

  /** Is this user seated at `gameId` from any other open tab? */
  function seatedElsewhere(userId: number, gameId: GameId, exceptSocket: string) {
    for (const s of io.sockets.sockets.values()) {
      if (s.id !== exceptSocket && s.data.player.id === userId && s.data.seatedAt === gameId) return true;
    }
    return false;
  }

  io.on("connection", (socket) => {
    const player = socket.data.player as PlayerSummary;
    socket.data.seatedAt = null as GameId | null;
    socket.join(`user:${player.id}`);
    const admin = socket.data.admin as boolean;
    socket.emit("session", { id: player.id, guest: !!player.guest, admin } satisfies SessionInfo);

    socket.emit("floor:counts", floorCounts());
    io.emit("floor:online", onlinePlayers());

    const tableFor = (gameId: unknown) => tables.get(gameId as GameId);
    const seatedTable = () => (socket.data.seatedAt ? tables.get(socket.data.seatedAt) : undefined);
    /** The blackjack table this socket is seated at, if it's at one (for blackjack's own events). */
    const bjTable = () => {
      const t = seatedTable();
      return t instanceof BlackjackTable ? t : undefined;
    };

    // Watching: see the table live without being "in the room" (spectators, room page).
    socket.on("table:watch", (gameId: string) => {
      const t = tableFor(gameId);
      if (!t) return;
      socket.join(t.channel);
      // Pai Gow hides other players' cards, so its view depends on who's asking.
      socket.emit(t.stateEvent, t instanceof PaiGowTable ? t.view(player.id) : t.view());
    });

    socket.on("table:unwatch", (gameId: string) => {
      const t = tableFor(gameId);
      if (t) socket.leave(t.channel);
    });

    // Joining: take a seat at the table.
    socket.on("table:sit", (gameId: string, ack: Ack) => {
      const t = tableFor(gameId);
      if (!t) return ack?.({ error: "That table isn't open yet" });
      socket.join(t.channel); // join first so this socket gets the state broadcast by sit()
      const err = t.sit(player);
      if (err) return ack?.({ error: err });
      socket.data.seatedAt = t.gameId;
      ack?.({});
    });

    socket.on("table:leave", () => {
      const t = seatedTable();
      if (!t) return;
      socket.data.seatedAt = null;
      t.leave(player.id);
    });

    // Testing tools, for admins only: bot players and rigged deals.
    socket.on("table:addBot", (ack?: Ack) => {
      const t = seatedTable();
      if (!admin) return ack?.({ error: "Only admins can add bots" });
      if (!ENABLE_TEST_BOTS || !t) return ack?.({ error: "Join the table first" });
      const err = t.addBot();
      ack?.(err ? { error: err } : {});
    });
    socket.on("table:removeBot", (ack?: Ack) => {
      const t = seatedTable();
      if (!admin) return ack?.({ error: "Only admins can remove bots" });
      if (!ENABLE_TEST_BOTS || !t) return ack?.({ error: "Join the table first" });
      const err = t.removeBot();
      ack?.(err ? { error: err } : {});
    });

    // Change (or, with no changes, just read) the rigs. Replies with the current settings.
    socket.on("admin:rigs", (change: unknown, ack?: (res: { error?: string; rigs?: unknown }) => void) => {
      if (typeof change === "function") [ack, change] = [change as typeof ack, {}];
      const t = seatedTable();
      if (!admin) return ack?.({ error: "Only admins can rig the deal" });
      if (!t) return ack?.({ error: "Join the table first" });
      const err = t.setRigs(player.id, (change ?? {}) as Record<string, unknown>);
      ack?.(err ? { error: err } : { rigs: t.rigsFor(player.id) });
    });

    socket.on("admin:count", (payload: unknown, ack?: Ack) => {
      const t = bjTable();
      if (!admin) return ack?.({ error: "Only admins can change the count" });
      if (!t) return ack?.({ error: "Join the table first" });
      const dir = (payload as { dir?: unknown } | null)?.dir;
      if (dir !== 1 && dir !== -1) return ack?.({ error: "dir must be 1 or -1" });
      const err = t.adjustCount(dir);
      ack?.(err ? { error: err } : {});
    });

    socket.on("admin:shuffle", (ack?: Ack) => {
      const t = bjTable();
      if (!admin) return ack?.({ error: "Only admins can shuffle" });
      if (!t) return ack?.({ error: "Join the table first" });
      t.reshuffle();
      ack?.({});
    });

    // Blackjack actions from the seated player.
    const bjHandler =
      (fn: (t: BlackjackTable, userId: number, payload: any) => string | null) =>
      (payload: unknown, ack?: Ack) => {
        if (typeof payload === "function") [ack, payload] = [payload as Ack, undefined];
        const t = bjTable();
        if (!t) return ack?.({ error: "You're not seated at a table" });
        const err = fn(t, player.id, payload);
        ack?.(err ? { error: err } : {});
      };

    // Pai Gow: ending your turn with your hand set (card indices: 5 high, 2 low).
    socket.on("pg:set", (payload: unknown, ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof PaiGowTable)) return ack?.({ error: "You're not seated at Pai Gow" });
      const p = payload as { high?: unknown; low?: unknown } | null;
      const err = t.setHand(player.id, p?.high, p?.low);
      ack?.(err ? { error: err } : {});
    });

    // Pai Gow: readying up for the next deal, and changing seats between rounds.
    socket.on("pg:ready", (ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof PaiGowTable)) return ack?.({ error: "You're not seated at Pai Gow" });
      const err = t.ready(player.id);
      ack?.(err ? { error: err } : {});
    });
    socket.on("pg:move", (payload: unknown, ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof PaiGowTable)) return ack?.({ error: "You're not seated at Pai Gow" });
      const err = t.moveSeat(player.id, (payload as { seat?: unknown } | null)?.seat);
      ack?.(err ? { error: err } : {});
    });

    // Pai Gow: betting, between rounds.
    socket.on("pg:bet", (payload: unknown, ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof PaiGowTable)) return ack?.({ error: "You're not seated at Pai Gow" });
      const p = payload as { amount?: unknown; spot?: unknown } | null;
      const err = t.addBet(player.id, p?.amount, p?.spot);
      ack?.(err ? { error: err } : {});
    });
    socket.on("pg:undo", (payload: unknown, ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof PaiGowTable)) return ack?.({ error: "You're not seated at Pai Gow" });
      const err = t.undoBet(player.id, (payload as { spot?: unknown } | null)?.spot);
      ack?.(err ? { error: err } : {});
    });
    socket.on("pg:clear", (ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof PaiGowTable)) return ack?.({ error: "You're not seated at Pai Gow" });
      const err = t.clearBet(player.id);
      ack?.(err ? { error: err } : {});
    });
    socket.on("pg:repeat", (ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof PaiGowTable)) return ack?.({ error: "You're not seated at Pai Gow" });
      const err = t.repeatBet(player.id);
      ack?.(err ? { error: err } : {});
    });

    // Pai Gow: giving up your hand this round.
    socket.on("pg:surrender", (ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof PaiGowTable)) return ack?.({ error: "You're not seated at Pai Gow" });
      const err = t.surrender(player.id);
      ack?.(err ? { error: err } : {});
    });

    // Baccarat: readying up for the next deal (Repeat bets last round's and readies up).
    socket.on("bac:ready", (ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof BaccaratTable)) return ack?.({ error: "You're not seated at Baccarat" });
      const err = t.ready(player.id);
      ack?.(err ? { error: err } : {});
    });
    socket.on("bac:repeat", (ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof BaccaratTable)) return ack?.({ error: "You're not seated at Baccarat" });
      const err = t.repeatBet(player.id);
      ack?.(err ? { error: err } : {});
    });

    // Baccarat: betting, between rounds.
    socket.on("bac:bet", (payload: unknown, ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof BaccaratTable)) return ack?.({ error: "You're not seated at Baccarat" });
      const p = payload as { amount?: unknown; spot?: unknown } | null;
      const err = t.addBet(player.id, p?.amount, p?.spot);
      ack?.(err ? { error: err } : {});
    });
    socket.on("bac:undo", (payload: unknown, ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof BaccaratTable)) return ack?.({ error: "You're not seated at Baccarat" });
      const err = t.undoBet(player.id, (payload as { spot?: unknown } | null)?.spot);
      ack?.(err ? { error: err } : {});
    });
    socket.on("bac:clear", (ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof BaccaratTable)) return ack?.({ error: "You're not seated at Baccarat" });
      const err = t.clearBet(player.id);
      ack?.(err ? { error: err } : {});
    });
    socket.on("bac:side", (payload: unknown, ack?: Ack) => {
      const t = seatedTable();
      if (!(t instanceof BaccaratTable)) return ack?.({ error: "You're not seated at Baccarat" });
      const err = t.setSideBet(player.id, (payload as { kind?: unknown } | null)?.kind);
      ack?.(err ? { error: err } : {});
    });

    socket.on("bj:bet", bjHandler((t, uid, p) => t.addBet(uid, Number(p?.amount), p?.spot)));
    socket.on("bj:clear", bjHandler((t, uid, p) => t.clearBet(uid, p?.spot)));
    socket.on("bj:undo", bjHandler((t, uid, p) => t.undoBet(uid, p?.spot)));
    socket.on("bj:repeat", bjHandler((t, uid) => t.repeatBet(uid)));
    socket.on("bj:ready", bjHandler((t, uid) => t.ready(uid)));
    socket.on("bj:insurance", bjHandler((t, uid, p) => t.insure(uid, p?.take === true)));
    socket.on("bj:speed", bjHandler((t, uid, p) => t.setSpeed(uid, p?.level)));
    socket.on(
      "bj:action",
      bjHandler((t, uid, p) => {
        const aimed =
          Number.isInteger(p?.hand) && Number.isInteger(p?.cards) ? { hand: p.hand, cards: p.cards } : undefined;
        return t.act(uid, p?.action as Action, aimed);
      }),
    );

    socket.on("disconnect", () => {
      const t = seatedTable();
      if (t && !seatedElsewhere(player.id, t.gameId, socket.id)) t.disconnected(player.id);
      io.emit("floor:online", onlinePlayers());
    });
  });

  return io;
}
