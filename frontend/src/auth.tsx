import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { useI18n } from "./i18n";

type AuthContextValue = {
  token: string | null;
  username: string | null;
  login: (username: string, password: string) => Promise<boolean>;
  setupPassword: (password: string, confirmPassword: string) => Promise<boolean>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);
const TOKEN_KEY = "pguard.session";
const USER_KEY = "pguard.user";

export function AuthProvider({ children }: { children: ReactNode }) {
  const { language } = useI18n();
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [username, setUsername] = useState<string | null>(() => localStorage.getItem(USER_KEY));
  const [checking, setChecking] = useState(Boolean(localStorage.getItem(TOKEN_KEY)));

  useEffect(() => {
    const expireSession = () => {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      setToken(null);
      setUsername(null);
    };
    window.addEventListener("pguard:unauthorized", expireSession);
    const savedToken = localStorage.getItem(TOKEN_KEY);
    if (!savedToken) {
      setChecking(false);
      return () => window.removeEventListener("pguard:unauthorized", expireSession);
    }
    fetch("/api/auth/me", { headers: { Authorization: `Bearer ${savedToken}` } })
      .then((response) => response.json())
      .then((body) => {
        if (!body.authenticated) {
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
          setToken(null);
          setUsername(null);
        } else {
          setUsername(body.user);
        }
      })
      .catch(() => {
        // A transient gateway or network failure must not erase a persisted session.
        setToken(savedToken);
        setUsername(localStorage.getItem(USER_KEY));
      })
      .finally(() => setChecking(false));
    return () => window.removeEventListener("pguard:unauthorized", expireSession);
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    token,
    username,
    setupPassword: async (password, confirmPassword) => {
      try {
        const response = await fetch("/api/auth/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password, confirm_password: confirmPassword }),
        });
        if (!response.ok) return false;
        const body = await response.json();
        if (!body.authenticated) return false;
        localStorage.setItem(TOKEN_KEY, body.token);
        localStorage.setItem(USER_KEY, body.user);
        setToken(body.token);
        setUsername(body.user);
        return true;
      } catch {
        return false;
      }
    },
    login: async (user, password) => {
      try {
        const response = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: user, password }),
        });
        if (!response.ok) return false;
        const body = await response.json();
        if (!body.authenticated) return false;
        localStorage.setItem(TOKEN_KEY, body.token);
        localStorage.setItem(USER_KEY, body.user);
        setToken(body.token);
        setUsername(body.user);
        return true;
      } catch {
        return false;
      }
    },
    logout: async () => {
      try {
        if (token) {
          await fetch("/api/auth/logout", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
          });
        }
      } catch {
        // Local state must still be cleared if the API is temporarily unreachable.
      } finally {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        setToken(null);
        setUsername(null);
      }
    },
  }), [token, username]);

  return <AuthContext.Provider value={value}>{checking ? (
    <div className="session-check" role="status" aria-live="polite">
      <span className="session-check-mark"><img src="/pguard-mark.svg" alt="" /></span>
      <LoaderCircle className="spin" size={18}/>
      <span>{language === "zh" ? "正在恢复会话…" : "Restoring session…"}</span>
    </div>
  ) : children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}

export function getSessionToken() {
  return localStorage.getItem(TOKEN_KEY);
}

