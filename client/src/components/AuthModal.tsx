import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../auth";

const inputClass =
  "w-full rounded-lg border border-white/10 bg-felt-950/70 px-3.5 py-2.5 outline-none transition focus:border-gold-400 focus:ring-2 focus:ring-gold-400/30";

export default function AuthModal() {
  const { authModal, openAuth, closeAuth, login, register } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Reset the form each time the popup opens or switches mode.
  useEffect(() => {
    setError(null);
    setPassword("");
    setConfirm("");
  }, [authModal]);

  // Close on Escape.
  useEffect(() => {
    if (!authModal) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeAuth();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [authModal, closeAuth]);

  if (!authModal) return null;
  const isRegister = authModal === "register";

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (isRegister && password !== confirm) return setError("Passwords don't match");
    setBusy(true);
    try {
      await (isRegister ? register : login)(username, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 px-4 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && closeAuth()}
    >
      <form
        onSubmit={onSubmit}
        className="relative w-full max-w-sm rounded-2xl border border-gold-500/25 bg-felt-900 p-7 shadow-2xl shadow-black/60"
      >
        <button
          type="button"
          onClick={closeAuth}
          aria-label="Close"
          className="absolute right-4 top-3 text-2xl text-stone-500 hover:text-stone-200"
        >
          ×
        </button>

        <h2 className="mb-5 font-display text-2xl font-semibold">
          {isRegister ? "Create an account" : "Welcome back"}
        </h2>

        <label className="mb-4 block">
          <span className="mb-1.5 block text-sm text-stone-300">Username</span>
          <input
            className={inputClass}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
            required
          />
        </label>

        <label className="mb-4 block">
          <span className="mb-1.5 block text-sm text-stone-300">Password</span>
          <input
            type="password"
            className={inputClass}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={isRegister ? "new-password" : "current-password"}
            required
          />
        </label>

        {isRegister && (
          <label className="mb-4 block">
            <span className="mb-1.5 block text-sm text-stone-300">Confirm password</span>
            <input
              type="password"
              className={inputClass}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
        )}

        {error && (
          <p className="mb-4 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-gold-400 py-2.5 font-semibold text-felt-950 transition hover:bg-gold-300 disabled:opacity-60"
        >
          {busy ? "One moment…" : isRegister ? "Create account" : "Log in"}
        </button>

        <p className="mt-5 text-center text-sm text-stone-400">
          {isRegister ? "Already have an account?" : "New here?"}{" "}
          <button
            type="button"
            onClick={() => openAuth(isRegister ? "login" : "register")}
            className="font-medium text-gold-400 hover:underline"
          >
            {isRegister ? "Log in" : "Create one"}
          </button>
        </p>
      </form>
    </div>
  );
}
