import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type User } from "./api";
import { socket } from "./socket";

export type AuthMode = "login" | "register";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Which auth popup is open (null = closed). */
  authModal: AuthMode | null;
  openAuth: (mode: AuthMode) => void;
  closeAuth: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authModal, setAuthModal] = useState<AuthMode | null>(null);

  // Restore an existing session on page load (the browser sends the cookie automatically).
  useEffect(() => {
    api
      .me()
      .then((r) => setUser(r.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  // The socket learns who you are from the cookie when it connects, so
  // (re)connect it whenever the logged-in user changes.
  useEffect(() => {
    if (loading) return;
    socket.disconnect().connect();
  }, [loading, user?.id]);

  // The server pushes your new net total whenever a round you played settles.
  useEffect(() => {
    const onUpdate = (u: { netTotal: number }) =>
      setUser((prev) => (prev ? { ...prev, netTotal: u.netTotal } : prev));
    socket.on("me:update", onUpdate);
    return () => void socket.off("me:update", onUpdate);
  }, []);

  const value: AuthState = {
    user,
    loading,
    login: async (u, p) => {
      setUser((await api.login(u, p)).user);
      setAuthModal(null);
    },
    register: async (u, p) => {
      setUser((await api.register(u, p)).user);
      setAuthModal(null);
    },
    logout: async () => {
      await api.logout();
      setUser(null);
    },
    authModal,
    openAuth: setAuthModal,
    closeAuth: () => setAuthModal(null),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
