"use client";

import { useEffect } from "react";

import { setKbUnauthorizedHandler } from "@/lib/kb-api";
import { useAuth } from "@/providers/auth-provider";

/** A KB failure alone cannot invalidate the platform session. */
export function useKbAuthBridge(): void {
  const { status, recheckSession } = useAuth();
  useEffect(() => {
    if (status !== "authenticated") return;
    setKbUnauthorizedHandler(() => void recheckSession());
    return () => setKbUnauthorizedHandler(null);
  }, [recheckSession, status]);
}
