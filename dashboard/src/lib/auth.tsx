import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SUPABASE_CONFIGURED } from "../config";
import { removeStored, readStored, writeStored } from "./storage";
import { supabase } from "./supabase";

const ADMIN_KEY = "accessai.admin";
const USER_KEY = "accessai.user";

export type AdminSession = {
  kind: "admin";
  email: string;
  accessToken: string;
  refreshToken: string;
};

export type UserSession = {
  kind: "user";
  userId: string;
  token: string;
};

export type Session = AdminSession | UserSession;

type StoredAdmin = {
  email: string;
  accessToken: string;
  refreshToken: string;
};

type StoredUser = {
  userId: string;
  token: string;
};

interface AuthValue {
  session: Session | null;
  ready: boolean;
  adminConfigured: boolean;
  signInAdmin: (email: string, password: string) => Promise<void>;
  signInUser: (userId: string, token: string) => void;
  signOut: () => Promise<void>;
  getAdminToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const adminActive = useRef(false);

  useEffect(() => {
    let active = true;

    void (async () => {
      const storedAdmin = readStored<StoredAdmin>(ADMIN_KEY);
      const storedUser = readStored<StoredUser>(USER_KEY);

      if (storedAdmin && supabase) {
        adminActive.current = true;
        try {
          const { data, error } = await supabase.auth.setSession({
            access_token: storedAdmin.accessToken,
            refresh_token: storedAdmin.refreshToken,
          });
          if (error || !data.session) throw error ?? new Error("no session");
          if (data.session.user.app_metadata?.role !== "admin") {
            throw new Error("not an admin");
          }

          const next: AdminSession = {
            kind: "admin",
            email: data.session.user.email ?? storedAdmin.email,
            accessToken: data.session.access_token,
            refreshToken:
              data.session.refresh_token ?? storedAdmin.refreshToken,
          };
          if (!active) return;
          setSession(next);
          writeStored(ADMIN_KEY, {
            email: next.email,
            accessToken: next.accessToken,
            refreshToken: next.refreshToken,
          });
          removeStored(USER_KEY);
        } catch {
          adminActive.current = false;
          removeStored(ADMIN_KEY);
          if (storedUser && active) {
            setSession({
              kind: "user",
              userId: storedUser.userId,
              token: storedUser.token,
            });
          }
        }
      } else if (storedUser) {
        adminActive.current = false;
        removeStored(ADMIN_KEY);
        if (active) {
          setSession({
            kind: "user",
            userId: storedUser.userId,
            token: storedUser.token,
          });
        }
      } else if (storedAdmin) {
        // Supabase is not configured, so the stored admin session is unusable.
        removeStored(ADMIN_KEY);
      }

      if (active) setReady(true);
    })();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!supabase) return;

    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!next) {
        if (adminActive.current) {
          adminActive.current = false;
          removeStored(ADMIN_KEY);
          setSession(null);
        }
        return;
      }
      if (!adminActive.current) return;
      if (next.user.app_metadata?.role !== "admin") return;

      const admin: AdminSession = {
        kind: "admin",
        email: next.user.email ?? "",
        accessToken: next.access_token,
        refreshToken: next.refresh_token ?? "",
      };
      setSession(admin);
      writeStored(ADMIN_KEY, {
        email: admin.email,
        accessToken: admin.accessToken,
        refreshToken: admin.refreshToken,
      });
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }, []);

  const signInAdmin = useCallback(async (email: string, password: string) => {
    if (!supabase) {
      throw new Error("Supabase is not configured");
    }
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) throw error;
    if (!data.session) throw new Error("No session returned");
    if (data.session.user.app_metadata?.role !== "admin") {
      await supabase.auth.signOut().catch(() => undefined);
      throw new Error("not an admin");
    }

    const admin: AdminSession = {
      kind: "admin",
      email: data.session.user.email ?? email,
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token ?? "",
    };
    adminActive.current = true;
    setSession(admin);
    writeStored(ADMIN_KEY, {
      email: admin.email,
      accessToken: admin.accessToken,
      refreshToken: admin.refreshToken,
    });
    removeStored(USER_KEY);
  }, []);

  const signInUser = useCallback((userId: string, token: string) => {
    adminActive.current = false;
    setSession({ kind: "user", userId, token });
    writeStored(USER_KEY, { userId, token });
    removeStored(ADMIN_KEY);
    void supabase?.auth.signOut().catch(() => undefined);
  }, []);

  const signOut = useCallback(async () => {
    adminActive.current = false;
    setSession(null);
    removeStored(ADMIN_KEY);
    removeStored(USER_KEY);
    try {
      await supabase?.auth.signOut();
    } catch {
      // ignore: local state is already cleared
    }
  }, []);

  const getAdminToken = useCallback(async (): Promise<string | null> => {
    if (!session || session.kind !== "admin") return null;
    if (!supabase) return session.accessToken;

    try {
      const { data, error } = await supabase.auth.getSession();
      if (!error && data.session?.access_token) {
        if (data.session.access_token !== session.accessToken) {
          const next: AdminSession = {
            ...session,
            accessToken: data.session.access_token,
            refreshToken:
              data.session.refresh_token ?? session.refreshToken,
          };
          setSession(next);
          writeStored(ADMIN_KEY, {
            email: next.email,
            accessToken: next.accessToken,
            refreshToken: next.refreshToken,
          });
        }
        return data.session.access_token;
      }
    } catch {
      // fall through to the cached token
    }
    return session.accessToken;
  }, [session]);

  const value = useMemo<AuthValue>(
    () => ({
      session,
      ready,
      adminConfigured: SUPABASE_CONFIGURED,
      signInAdmin,
      signInUser,
      signOut,
      getAdminToken,
    }),
    [session, ready, signInAdmin, signInUser, signOut, getAdminToken],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
