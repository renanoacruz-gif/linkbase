import { sql } from "./db";

export type Settings = {
  appearance: { theme: "dark" | "light" | "system"; density: "comfortable" | "compact"; libraryView: "list" | "grid" | "table" };
  processing: { autoAnalyze: boolean; checkIntervalDays: number; autoReanalyzeOnChange: boolean };
  ai: {
    enabled: boolean;
    useInAutoProcessing: boolean;
    useInAssistant: boolean;
    semanticSearch: boolean;
    allowPrivateToExternal: boolean;
    maxCallsPerDay: number;
    maxMonthlyUsd: number;
    maxMonthlyTokens: number;
    prices: Record<string, { input: number; output: number }>;
  };
  privacy: { privateByDefaultForFiles: boolean };
  notifications: { pushOnBatchDone: boolean };
};

export const DEFAULT_SETTINGS: Settings = {
  appearance: { theme: "system", density: "comfortable", libraryView: "list" },
  processing: { autoAnalyze: true, checkIntervalDays: 30, autoReanalyzeOnChange: false },
  ai: {
    enabled: false,
    useInAutoProcessing: false,
    useInAssistant: true,
    semanticSearch: true,
    allowPrivateToExternal: false,
    maxCallsPerDay: 100,
    maxMonthlyUsd: 2,
    maxMonthlyTokens: 0,
    prices: {},
  },
  privacy: { privateByDefaultForFiles: true },
  notifications: { pushOnBatchDone: false },
};

function merge<T>(base: T, over: unknown): T {
  if (!over || typeof over !== "object" || Array.isArray(over)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
    const b = (base as Record<string, unknown>)[k];
    if (b && typeof b === "object" && !Array.isArray(b) && k !== "prices") out[k] = merge(b, v);
    else if (k === "prices" && v && typeof v === "object") out[k] = v;
    else if (b === undefined || typeof b === typeof v) out[k] = v;
  }
  return out as T;
}

export async function getSettings(userId: string): Promise<Settings> {
  const [r] = await sql`select data from settings where user_id = ${userId}`;
  return merge(DEFAULT_SETTINGS, r?.data);
}

export async function saveSettings(userId: string, patch: unknown): Promise<Settings> {
  const next = merge(await getSettings(userId), patch);
  next.ai.maxCallsPerDay = Math.max(0, Math.min(10000, Number(next.ai.maxCallsPerDay) || 0));
  next.ai.maxMonthlyUsd = Math.max(0, Number(next.ai.maxMonthlyUsd) || 0);
  next.processing.checkIntervalDays = Math.max(0, Math.min(365, Number(next.processing.checkIntervalDays) || 0));
  await sql`insert into settings (user_id, data, updated_at) values (${userId}, ${sql.json(next as never)}, now())
            on conflict (user_id) do update set data = excluded.data, updated_at = now()`;
  return next;
}
