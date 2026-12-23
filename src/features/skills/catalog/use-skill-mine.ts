import { useCallback, useEffect, useState } from "react";

import type { SkillMarketClient } from "../api/client";
import { skillCatalogViewModelAdapter, type CatalogItemViewModel } from "../contracts/catalog-view-model";
import { SkillMarketError } from "../contracts/error";
import {
  skillDraftSummariesAdapter,
  type SkillDraftSummaryViewModel,
} from "../contracts/skill-mine-view-model";

export interface SkillMineData {
  draftsDenied: boolean;
  drafts: SkillDraftSummaryViewModel[];
  enabled: CatalogItemViewModel[];
  available: CatalogItemViewModel[];
}

export type SkillMineState =
  | { kind: "loading" }
  | { kind: "success"; data: SkillMineData }
  | { kind: "error"; error: SkillMarketError };

export function useSkillMine(client: SkillMarketClient, canCreate: boolean, recheckSession: () => void) {
  const [generation, setGeneration] = useState(0);
  const [state, setState] = useState<SkillMineState>({ kind: "loading" });

  const refresh = useCallback(() => {
    setState({ kind: "loading" });
    setGeneration((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      client.query(
        { mode: "daily", operation: "getSkillCatalog", queryParameters: {}, signal: controller.signal },
        skillCatalogViewModelAdapter,
      ),
      canCreate ? client.query(
        { mode: "daily", operation: "listDrafts", signal: controller.signal },
        skillDraftSummariesAdapter,
      ).catch((error: unknown) => {
        if (hasStatus(error, 403)) return null;
        throw error;
      }) : [],
    ]).then(([catalog, drafts]) => {
      if (controller.signal.aborted) return;
      const market = catalog.items.filter((item) => item.source === "market" && !item.conflict);
      setState({
        kind: "success",
        data: {
          drafts: drafts ?? [],
          draftsDenied: drafts === null,
          enabled: market.filter((item) => item.installState === "enabled"),
          available: market.filter((item) => item.installState === "installable"),
        },
      });
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (hasStatus(error, 401)) recheckSession();
      setState({ kind: "error", error: toSkillMarketError(error) });
    });
    return () => controller.abort();
  }, [client, generation, canCreate, recheckSession]);

  return { refresh, state };
}

function toSkillMarketError(error: unknown): SkillMarketError {
  if (error instanceof SkillMarketError) return error;
  return new SkillMarketError({
    code: "SKILL_MARKET_UPSTREAM_UNAVAILABLE",
    presentation: "unavailable",
    recovery: "retry",
    retryable: true,
    status: 502,
    userMessage: "Skill Market 服务暂不可用，请稍后重试。",
  });
}

function hasStatus(error: unknown, status: number): boolean {
  return typeof error === "object" && error !== null && "status" in error && error.status === status;
}
