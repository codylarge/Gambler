import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { ENABLE_TEST_BOTS } from "../../../../shared/games";
import { ACE_HIGH_NAMES, FORTUNE_PAYS, PG_RULES, type AceHighKind, type FortuneKind, type PgBetSpot } from "../../../../shared/paigow";
import { useAuth } from "../../auth";
import { useChipPlacement } from "../../components/ChipMenu";
import { preloadCards } from "../../components/PlayingCard";
import { formatNet, netColor } from "../../format";
import { emitAck, usePaiGowWatch, useTakeSeat } from "../../realtime";
import { socket, useSession } from "../../socket";
import { useTableTheme } from "../../tableTheme";
import { HandSettingContext, useHandSetting } from "./handSetting";
import MyCards from "./MyCards";
import PaiGowTable from "./PaiGowTable";
import RoundSummary from "../../components/RoundSummary";
import { paiGowSummary } from "./roundSummary";

/**
 * The full-screen Pai Gow table. Being on this page = being seated, as at blackjack.
 * The table deals on its own while anyone's seated. Your cards come up big along
 * the bottom for you to set into your H and L boxes, then End turn.
 */
export default function PaiGowPlay({ gameId, name }: { gameId: string; name: string }) {
  const { user } = useAuth();
  const session = useSession();
  const myId = session?.id;
  const snap = usePaiGowWatch(gameId);
  useTakeSeat(gameId, preloadCards);
  useTableTheme(gameId);
  const [toast, setToast] = useState<string | null>(null);
  // Whether the table's laid out narrow, so your End turn buttons go on it.
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(id);
  }, [toast]);
  const send = useCallback(async (event: string, payload?: unknown) => {
    const err = await (payload === undefined ? emitAck(event) : emitAck(event, payload));
    if (err) setToast(err);
  }, []);
  const { chip, setChip, onSpot, dropChip, menu: chipMenu } = useChipPlacement<PgBetSpot>({
    open: snap?.view.phase === "waiting",
    place: (spot, amount) => send("pg:bet", { spot, amount }),
    undo: (spot) => send("pg:undo", { spot }),
  });
  const handSetting = useHandSetting(snap, myId, setToast);

  const seats = snap?.view.seats ?? [];
  const mySeat = seats.find((s) => s?.userId === myId);
  const seated = seats.filter((s) => s && !s.leaving).length;
  const botCount = seats.filter((s) => s?.bot).length;

  return (
    <HandSettingContext.Provider value={handSetting}>
    {/* Nothing here is for selecting, and the browser's own dragging only gets in the way of ours. */}
    <div className="flex h-dvh select-none flex-col overflow-hidden" onDragStart={(e) => e.preventDefault()}>
      <header className="flex items-center justify-between gap-2 border-b border-white/10 bg-black/30 px-2 py-2 sm:gap-4 sm:px-4 sm:py-2.5 [@media(max-height:500px)]:py-1">
        <div className="flex items-center gap-2">
          <Link
            to={`/table/${gameId}`}
            className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-stone-300 transition hover:border-primary hover:text-primary"
          >
            ← Leave<span className="hidden sm:inline"> table</span>
          </Link>
          {session?.admin && mySeat && <Rigs onError={setToast} />}
          {ENABLE_TEST_BOTS && session?.admin && (
            <div className="flex items-center gap-1 rounded-lg border border-dashed border-white/15 px-1.5 py-1 text-xs text-stone-400">
              <span className="hidden px-1 sm:inline">Bots</span>
              <button
                onClick={() => send("table:addBot")}
                disabled={seated >= PG_RULES.seats}
                className="rounded px-2 py-0.5 hover:bg-white/10 hover:text-stone-200 disabled:opacity-30"
                title="Add a bot player (for testing): it takes the free seat nearest the middle"
              >
                +<span className="hidden sm:inline"> Add</span>
              </button>
              <button
                onClick={() => send("table:removeBot")}
                disabled={botCount === 0}
                className="rounded px-2 py-0.5 hover:bg-white/10 hover:text-stone-200 disabled:opacity-30"
                title="Remove the newest bot"
              >
                −<span className="hidden sm:inline"> Remove</span>
              </button>
            </div>
          )}
        </div>
        <div className="text-center">
          <div className="font-display text-lg font-bold text-primary">{name}</div>
          <div className="hidden text-[11px] text-stone-400 sm:block [@media(max-height:500px)]:hidden">
            {seated}/{PG_RULES.seats} seated
          </div>
        </div>
        {user ? (
          <div className="text-right text-sm">
            <div className="font-medium">{user.username}</div>
            <div className={`text-xs tabular-nums ${netColor(user.netTotal)}`}>Net {formatNet(user.netTotal)}</div>
          </div>
        ) : (
          <div className="text-right text-sm">
            <div className="font-medium">
              {mySeat?.username ?? "Guest"} <span className="text-xs font-normal text-stone-500">(guest)</span>
            </div>
          </div>
        )}
      </header>

      <main className="min-h-0 flex-1 p-2 sm:p-3 md:p-5 [@media(max-height:500px)]:p-1.5">
        <PaiGowTable
          snap={snap}
          myUserId={myId}
          onSpot={onSpot}
          onNarrow={setNarrow}
          onMoveSeat={async (seat) => {
            const err = await emitAck("pg:move", { seat });
            if (err) setToast(err);
          }}
        />
      </main>

      <footer className="grid min-h-20 place-items-center border-t border-white/15 bg-gradient-to-b from-[#303033] to-[#121213] px-2 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] sm:min-h-24 sm:px-4 sm:py-3 [@media(max-height:500px)]:min-h-0 [@media(max-height:500px)]:py-1.5">
        <MyCards view={snap?.view ?? null} myUserId={myId} buttonsOnTable={narrow} onError={setToast} chip={chip} onChip={setChip} onDropChip={dropChip} />
      </footer>

      {chipMenu}

      {(() => {
        const summary = paiGowSummary(snap?.view ?? null, myId);
        return (
          <RoundSummary
            roundKey={summary?.key ?? ""}
            lines={summary?.lines ?? null}
            total={summary?.total ?? 0}
            jackpot={summary?.jackpot}
          />
        );
      })()}

      {toast && (
        <div className="animate-pop fixed bottom-28 left-1/2 -translate-x-1/2 rounded-lg border border-red-400/30 bg-red-950/90 px-4 py-2 text-sm text-red-200 shadow-xl">
          {toast}
        </div>
      )}
    </div>
    </HandSettingContext.Provider>
  );
}

type PgRigs = { aceHigh: AceHighKind | null; fortune: FortuneKind | null };

/** Admin testing: make every deal an ace high, or give yourself a Fortune Bonus hand, from the next one. */
function Rigs({ onError }: { onError: (msg: string) => void }) {
  const [rigs, setRigs] = useState<PgRigs>({ aceHigh: null, fortune: null });
  const change = useCallback(
    (c: Partial<PgRigs>) => {
      socket.emit("admin:rigs", c, (res: { error?: string; rigs?: PgRigs }) => {
        if (res.error) onError(res.error);
        else if (res.rigs) setRigs(res.rigs);
      });
    },
    [onError],
  );
  // Read the current settings when the controls appear.
  useEffect(() => change({}), [change]);

  return (
    <div className="flex flex-col gap-1 rounded-lg border border-dashed border-white/15 px-1.5 py-1 text-xs text-stone-400 lg:flex-row lg:gap-2">
      <RigSelect
        label="Ace high"
        title="Testing rig (admin only): the dealer gets ace high every deal, starting with the next. 'Player and dealer' gives you one too."
        value={rigs.aceHigh}
        options={(Object.keys(ACE_HIGH_NAMES) as AceHighKind[]).map((k) => [k, ACE_HIGH_NAMES[k]])}
        onChange={(aceHigh) => change({ aceHigh })}
      />
      <RigSelect
        label="Fortune"
        title="Testing rig (admin only): you're dealt this hand every time, starting with the next deal. Turns off an ace high rig it can't happen with."
        value={rigs.fortune}
        options={(Object.keys(FORTUNE_PAYS) as FortuneKind[]).map((k) => [k, FORTUNE_PAYS[k].name])}
        onChange={(fortune) => change({ fortune })}
      />
    </div>
  );
}

function RigSelect<K extends string>({
  label,
  title,
  value,
  options,
  onChange,
}: {
  label: string;
  title: string;
  value: K | null;
  options: [K, string][];
  onChange: (value: K | null) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-1 whitespace-nowrap" title={title}>
      <span className="hidden px-1 sm:inline">{label}</span>
      <select
        aria-label={`${label} rig`}
        value={value ?? ""}
        onChange={(e) => onChange((e.target.value || null) as K | null)}
        className={`w-14 rounded bg-black/40 px-1 py-0.5 sm:w-28 lg:w-auto ${value ? "text-primary" : ""}`}
      >
        <option value="">Off</option>
        {options.map(([k, name]) => (
          <option key={k} value={k}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
