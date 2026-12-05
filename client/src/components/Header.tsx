import { Link } from "react-router";
import { useAuth } from "../auth";
import { formatNet, netColor } from "../format";

export default function Header() {
  const { user, logout, openAuth } = useAuth();

  return (
    <header className="flex items-center justify-between py-5">
      <Link to="/" className="flex items-center gap-3">
        <img src="/assets/chips/chip_1000.webp" alt="" className="h-9 w-9" />
        <span className="font-display text-2xl font-extrabold text-gold-400">Gambler</span>
      </Link>

      {user ? (
        <div className="flex items-center gap-5">
          <div className="text-right">
            <div className="text-sm font-medium">{user.username}</div>
            <div className={`text-xs tabular-nums ${netColor(user.netTotal)}`}>
              Net {formatNet(user.netTotal)}
            </div>
          </div>
          <button
            onClick={logout}
            className="rounded-lg border border-white/15 px-3.5 py-1.5 text-sm text-stone-300 transition hover:border-gold-400 hover:text-gold-300"
          >
            Log out
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <button
            onClick={() => openAuth("login")}
            className="rounded-lg px-3.5 py-1.5 text-sm text-stone-300 transition hover:text-gold-300"
          >
            Log in
          </button>
          <button
            onClick={() => openAuth("register")}
            className="rounded-lg bg-gold-400 px-3.5 py-1.5 text-sm font-semibold text-felt-950 transition hover:bg-gold-300"
          >
            Sign up
          </button>
        </div>
      )}
    </header>
  );
}
