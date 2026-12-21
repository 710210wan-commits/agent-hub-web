"use client";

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

import {
  createGlobalAuthClient,
  type GlobalAuthClient,
  type GlobalAuthUser,
} from "@/features/auth/global-auth-client";

export type AuthStatus =
  | "checking"
  | "anonymous"
  | "authenticated"
  | "error";

export type { GlobalAuthUser as AuthUser };

export interface AuthContextValue {
  status: AuthStatus;
  user?: GlobalAuthUser;
  errorMessage?: string;
  /** 登录/退出/失效/换身份时递增，供各页面重置本地状态 */
  identityGeneration: number;
  login(username: string, password: string): Promise<void>;
  recheckSession(): Promise<void>;
  logout(): Promise<void>;
  retry(): void;
  invalidate(): void;
  /** 兼容旧接口：统一登录后浏览器靠 Cookie 鉴权，无需额外请求头 */
  getRequestHeaders(): Record<string, string>;
}

interface AuthState {
  status: AuthStatus;
  user?: GlobalAuthUser;
  errorMessage?: string;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  client: clientOverride,
}: {
  children: ReactNode;
  client?: GlobalAuthClient;
}) {
  const defaultClient = useMemo(() => createGlobalAuthClient(), []);
  const client = clientOverride ?? defaultClient;
  const [state, setState] = useState<AuthState>({ status: "checking" });
  const [identityGeneration, setIdentityGeneration] = useState(0);
  const mountedRef = useRef(true);
  const operationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const lastIdentityRef = useRef<string | null>(null);

  const sessionRef = useRef<GlobalAuthUser | null>(null);
  const checkRef = useRef<Promise<void> | null>(null);

  const beginOperation = useCallback(() => {
    sessionRef.current = null;
    checkRef.current = null;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    operationRef.current += 1;
    return { controller, operation: operationRef.current };
  }, []);

  const isCurrent = useCallback(
    (operation: number, signal: AbortSignal) =>
      mountedRef.current &&
      operationRef.current === operation &&
      !signal.aborted,
    [],
  );

  const applyIdentity = useCallback((user: GlobalAuthUser) => {
    sessionRef.current = user;
    const identity = user.id;
    if (lastIdentityRef.current && lastIdentityRef.current !== identity) clearSessionCache();
    if (lastIdentityRef.current !== identity) {
      setIdentityGeneration((value) => value + 1);
    }
    lastIdentityRef.current = identity;
    setState({ status: "authenticated", user });
  }, []);

  const clearConfirmedIdentity = useCallback((errorMessage?: string) => {
    clearSessionCache();
    if (lastIdentityRef.current !== null) {
      setIdentityGeneration((value) => value + 1);
    }
    sessionRef.current = null;
    lastIdentityRef.current = null;
    setState({ status: "anonymous", errorMessage });
  }, []);

  const restore = useCallback(async () => {
    const { controller, operation } = beginOperation();
    setState({ status: "checking" });
    try {
      const result = await client.getAuthStatus(controller.signal);
      if (!isCurrent(operation, controller.signal)) return;
      applyIdentity(result.user);
    } catch (error) {
      if (!isCurrent(operation, controller.signal)) return;
      if (isAuthRequired(error)) {
        clearConfirmedIdentity();
        return;
      }
      setState({
        status: "error",
        errorMessage: safeError(error, "无法连接登录服务，请稍后重试"),
      });
    }
  }, [applyIdentity, beginOperation, clearConfirmedIdentity, client, isCurrent]);

  const login = useCallback(
    async (username: string, password: string) => {
      const { controller, operation } = beginOperation();
      setState({ status: "checking" });
      try {
        const result = await client.login(
          { username, password },
          controller.signal,
        );
        if (!isCurrent(operation, controller.signal)) return;
        applyIdentity(result.user);
        announceSessionChange();
      } catch (error) {
        if (!isCurrent(operation, controller.signal)) return;
        clearConfirmedIdentity(safeError(error, "登录失败，请稍后重试"));
      }
    },
    [applyIdentity, beginOperation, clearConfirmedIdentity, client, isCurrent],
  );

  const logout = useCallback(async () => {
    const { controller, operation } = beginOperation();
    setState({ status: "checking" });
    try {
      await client.logout(controller.signal);
      if (!isCurrent(operation, controller.signal)) return;
      clearConfirmedIdentity();
      announceSessionChange();
    } catch (error) {
      if (!isCurrent(operation, controller.signal)) return;
      setState({
        status: "error",
        errorMessage: safeError(error, "退出失败，请稍后重试"),
      });
    }
  }, [beginOperation, clearConfirmedIdentity, client, isCurrent]);

  const retry = useCallback(() => {
    void restore();
  }, [restore]);

  const invalidate = useCallback(() => {
    // Requests retain the identity that issued them, even across a new login.
    if (!state.user || sessionRef.current !== state.user) return;
    abortRef.current?.abort();
    operationRef.current += 1;
    clearConfirmedIdentity();
  }, [clearConfirmedIdentity, state.user]);

  const recheckSession = useCallback(async () => {
    if (!state.user || sessionRef.current !== state.user) return;
    if (checkRef.current) return checkRef.current;
    const operation = operationRef.current;
    const signal = abortRef.current!.signal;
    const check = client.getAuthStatus(signal).then(({ user }) => {
      if (isCurrent(operation, signal) && user.id !== state.user?.id) applyIdentity(user);
    }).catch((error: unknown) => {
      if (isCurrent(operation, signal) && isAuthRequired(error)) invalidate();
    }).finally(() => {
      if (isCurrent(operation, signal)) checkRef.current = null;
    });
    checkRef.current = check;
    return check;
  }, [applyIdentity, client, invalidate, isCurrent, state.user]);

  useEffect(() => {
    const onChange = (event: StorageEvent) => {
      if (event.key !== sessionKey) return;
      clearSessionCache();
      void restore();
    };
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) void restore();
    };
    window.addEventListener("storage", onChange);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("storage", onChange);
      window.removeEventListener("pageshow", onShow);
    };
  }, [restore]);

  useEffect(() => {
    mountedRef.current = true;
    // 初始状态已是 checking，挂载恢复无需再 setState（lint: set-state-in-effect）
    const { controller, operation } = beginOperation();
    void client
      .getAuthStatus(controller.signal)
      .then((result) => {
        if (!isCurrent(operation, controller.signal)) return;
        applyIdentity(result.user);
      })
      .catch((error: unknown) => {
        if (!isCurrent(operation, controller.signal)) return;
        if (isAuthRequired(error)) {
          clearConfirmedIdentity();
          return;
        }
        setState({
          status: "error",
          errorMessage: safeError(error, "无法连接登录服务，请稍后重试"),
        });
      });
    return () => {
      mountedRef.current = false;
      operationRef.current += 1;
      abortRef.current?.abort();
    };
  }, [
    applyIdentity,
    beginOperation,
    clearConfirmedIdentity,
    client,
    isCurrent,
  ]);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      identityGeneration,
      login,
      recheckSession,
      logout,
      retry,
      invalidate,
      getRequestHeaders: () => ({}),
    }),
    [identityGeneration, invalidate, login, recheckSession, logout, retry, state],
  );

  return (
    <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth 必须在 AuthProvider 内使用");
  return value;
}

function isAuthRequired(error: unknown): boolean {
  // 结构判断而非 instanceof：跨 bundle/测试替身场景更稳
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "AUTH_REQUIRED"
  );
}

function safeError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const sessionKey = "dsi:session-change";
function announceSessionChange() {
  try {
    localStorage.setItem(sessionKey, String(Date.now()));
  } catch {
    // Storage is optional. The server cookie remains authoritative.
  }
}

function clearSessionCache() {
  try {
    for (const key of ["agent-hub:skill-route:daily", "agent-hub:skill-route:work",
      "skill-creator-safe-progress", "agent-loop-session-id"]) sessionStorage.removeItem(key);
  } catch {
    // A browser may disable storage.
  }
}
