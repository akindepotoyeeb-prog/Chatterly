import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import * as authService from "../services/authService.js";

/* User state is held in memory; JWTs are managed by authService in sessionStorage. */
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const currentUser = await authService.getCurrentUser();
      setUser(currentUser);
      return currentUser;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    authService
      .getCurrentUser()
      .then((u) => {
        if (!cancelled) setUser(u);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    const handleSessionExpired = () => {
      if (!cancelled) setUser(null);
    };

    window.addEventListener("auth:expired", handleSessionExpired);
    return () => {
      cancelled = true;
      window.removeEventListener("auth:expired", handleSessionExpired);
    };
  }, []);

  const signIn = useCallback(async (credentials) => {
    const result = await authService.signIn(credentials);
    if (!result?.requires_2fa && result?.user) {
      setUser(result.user);
    }
    return result;
  }, []);


  const signUp = useCallback(async (details) => {
    // Registration creates an unverified account and issues a restricted
    // verification token—do NOT set authenticated user state here.
    return authService.signUp(details);
  }, []);

  const signOut = useCallback(async () => {
    await authService.signOut();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      setUser,
      loading,
      isAuthenticated: Boolean(user),
      refreshUser,
      signIn,
      signUp,
      signOut,
    }),
    [user, loading, refreshUser, signIn, signUp, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// Context modules intentionally export both their provider and matching hook.
// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
