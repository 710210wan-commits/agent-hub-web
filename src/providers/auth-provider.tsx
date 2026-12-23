"use client";

import { useMemo, type ReactNode } from "react";
import {
  AuthProvider as IamProvider,
  useAuth as useSession,
  type AuthContextValue as SessionContext,
} from "@platform-iam/react";
import {
  createGlobalAuthClient,
  type GlobalAuthClient,
} from "@/features/auth/global-auth-client";

export {
  usePermission,
  type AuthStatus,
  type AuthUser,
} from "@platform-iam/react";
export type AuthContextValue = SessionContext & {
  getRequestHeaders(): Record<string, string>;
};

const cookieHeaders = () => ({});

export function useAuth(): AuthContextValue {
  const session = useSession();
  return useMemo(
    () => ({ ...session, getRequestHeaders: cookieHeaders }),
    [session],
  );
}

export function AuthProvider({
  children,
  client,
}: {
  children: ReactNode;
  client?: GlobalAuthClient;
}) {
  const active = useMemo(() => client ?? createGlobalAuthClient(), [client]);
  return (
    <IamProvider
      client={active}
      clearSessionCache={clearSessionCache}
      sessionKey="dsi:session-change"
    >
      {children}
    </IamProvider>
  );
}

function clearSessionCache() {
  try {
    for (const key of [
      "agent-hub:skill-route:daily",
      "agent-hub:skill-route:work",
      "skill-creator-safe-progress",
      "agent-loop-session-id",
    ])
      sessionStorage.removeItem(key);
  } catch {
    // A browser may disable storage.
  }
}
