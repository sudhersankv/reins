/**
 * Console session: base URL + admin token + actor name, persisted in
 * localStorage. The actor is required for any mutating call (D4) and is shown
 * in the header so every approval is attributable on camera.
 */

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { createApi, type ApiClient, type ApiCredentials } from "./api";
import { createMockApi } from "./mock";

const LS_KEY = "reins.session.v1";
export const MOCK = import.meta.env.VITE_MOCK === "1";
export const FLAGSMITH_URL: string =
  (import.meta.env.VITE_FLAGSMITH_URL as string | undefined) ?? "https://reins-flagsmith.fly.dev";

export interface Session {
  creds: ApiCredentials;
  api: ApiClient;
}

interface SessionCtx {
  session: Session | null;
  signIn: (creds: ApiCredentials) => void;
  signOut: () => void;
}

const Ctx = createContext<SessionCtx | null>(null);

function load(): ApiCredentials | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ApiCredentials>;
    if (
      typeof parsed.baseUrl === "string" &&
      typeof parsed.token === "string" &&
      typeof parsed.actor === "string" &&
      parsed.token !== "" &&
      parsed.actor !== ""
    ) {
      return { baseUrl: parsed.baseUrl, token: parsed.token, actor: parsed.actor };
    }
    return null;
  } catch {
    return null;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [creds, setCreds] = useState<ApiCredentials | null>(() => (MOCK ? null : load()));

  const signIn = useCallback((c: ApiCredentials) => {
    if (!MOCK) {
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(c));
      } catch {
        /* storage unavailable — session still works for this tab */
      }
    }
    setCreds(c);
  }, []);

  const signOut = useCallback(() => {
    if (!MOCK) {
      try {
        localStorage.removeItem(LS_KEY);
      } catch {
        /* ignore */
      }
    }
    setCreds(null);
  }, []);

  const value = useMemo<SessionCtx>(() => {
    if (MOCK) {
      return {
        session: { creds: { baseUrl: "mock", token: "mock", actor: "you" }, api: createMockApi() },
        signIn,
        signOut,
      };
    }
    return {
      session: creds ? { creds, api: createApi(creds) } : null,
      signIn,
      signOut,
    };
  }, [creds, signIn, signOut]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSession outside SessionProvider");
  return ctx;
}
