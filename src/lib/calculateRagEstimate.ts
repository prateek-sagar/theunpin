/**
 * calculateRagEstimate.ts
 * ---------------------------------------------------------------------------
 * Pure, deterministic calculation engine for the RAG cost & urgency
 * calculator. No React, no browser APIs — safe to share between the client
 * bundle, the Vercel function, and a dev server middleware.
 */

import {
  ESTIMATE_CONFIG,
  GLUE_CONFIG,
  KB_BY_VALUE,
  PRIORITY_BY_VALUE,
  QUERY_BY_VALUE,
  VECTOR_CONFIG,
  type DailyQueries,
  type KbSize,
  type Priority,
} from "../config/ragPricingConfig.ts";

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export interface RagInput {
  kbSize: KbSize;
  dailyQueries: DailyQueries;
  priority: Priority;
}

export interface CalculateOptions {
  /** Override the contextual USD → INR rate (defaults to config). */
  inrRate?: number;
}

export type Severity = "high" | "medium" | "low";

export interface Diagnostic {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
}

export interface LlmBreakdown {
  monthlyQueries: number;
  inputTokens: number;
  cachedRatio: number;
  outputTokens: number;
  totalInputM: number;
  cachedInputM: number;
  uncachedInputM: number;
  outputM: number;
  inputRate: number;
  cachedInputRate: number;
  outputRate: number;
  monthlyUsd: number;
  withoutCacheUsd: number;
  cacheSavingsUsd: number;
}

export interface VectorBreakdown {
  vectorCount: number;
  dimensions: number;
  indexOverheadMultiplier: number;
  float32RawGb: number;
  float32EffectiveGb: number;
  binaryRawGb: number;
  binaryEffectiveGb: number;
  ramReductionPct: number;
  compressionRatio: number;
  fullUsd: number;
  binaryUsd: number;
  activeUsd: number;
  activeMode: "full" | "binary";
  savingsUsd: number;
}

export interface GlueBreakdown {
  ingestionUsd: number;
  runtimeUsd: number;
  hostingUsd: number;
  monthlyUsd: number;
}

export interface RagEstimate {
  input: RagInput;
  monthlyQueries: number;
  llmMonthlyUsd: number;
  vectorFullUsd: number;
  vectorBinaryUsd: number;
  activeVectorUsd: number;
  activeVectorMode: "full" | "binary";
  glueAppMonthlyUsd: number;
  totalMonthlyUsd: number;
  lowEstimate: number;
  highEstimate: number;
  inrMonthly: number;
  inrRate: number;
  promptCacheSavingsUsd: number;
  uncachedWithoutCacheUsd: number;
  ramReductionPct: number;
  llm: LlmBreakdown;
  vector: VectorBreakdown;
  glue: GlueBreakdown;
  diagnostics: Diagnostic[];
}

/* -------------------------------------------------------------------------- */
/* Formatting helpers (diagnostics are plain strings, so format here)         */
/* -------------------------------------------------------------------------- */

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const integer = new Intl.NumberFormat("en-US");

function formatStorage(gb: number): string {
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(1, Math.round(gb * 1_000))} MB`;
}

/* -------------------------------------------------------------------------- */
/* Engine                                                                     */
/* -------------------------------------------------------------------------- */

export function calculateRagEstimate(
  input: RagInput,
  options: CalculateOptions = {},
): RagEstimate {
  const kb = KB_BY_VALUE[input.kbSize];
  const volume = QUERY_BY_VALUE[input.dailyQueries];
  const profile = PRIORITY_BY_VALUE[input.priority];

  if (!kb || !volume || !profile) {
    throw new TypeError("calculateRagEstimate received an unknown calculator preset.");
  }

  const inrRate =
    typeof options.inrRate === "number" && Number.isFinite(options.inrRate) && options.inrRate > 0
      ? options.inrRate
      : ESTIMATE_CONFIG.inrPerUsd;

  /* ---------------------------------------------------------------------- */
  /* Layer 1 — LLM API + prompt caching                                     */
  /* ---------------------------------------------------------------------- */

  const monthlyQueries = volume.dailyQueries * ESTIMATE_CONFIG.daysPerMonth;

  const totalInputM = (monthlyQueries * profile.inputTokens) / 1_000_000;
  const cachedInputM = totalInputM * profile.cachedRatio;
  const uncachedInputM = totalInputM - cachedInputM;
  const outputM = (monthlyQueries * profile.outputTokens) / 1_000_000;

  const llmMonthlyUsd =
    uncachedInputM * profile.inputRate +
    cachedInputM * profile.cachedInputRate +
    outputM * profile.outputRate;

  const uncachedWithoutCacheUsd =
    totalInputM * profile.inputRate + outputM * profile.outputRate;

  const llm: LlmBreakdown = {
    monthlyQueries,
    inputTokens: profile.inputTokens,
    cachedRatio: profile.cachedRatio,
    outputTokens: profile.outputTokens,
    totalInputM,
    cachedInputM,
    uncachedInputM,
    outputM,
    inputRate: profile.inputRate,
    cachedInputRate: profile.cachedInputRate,
    outputRate: profile.outputRate,
    monthlyUsd: llmMonthlyUsd,
    withoutCacheUsd: uncachedWithoutCacheUsd,
    cacheSavingsUsd: uncachedWithoutCacheUsd - llmMonthlyUsd,
  };

  /* ---------------------------------------------------------------------- */
  /* Layer 2 — Vector storage, RAM, Float32 vs binary                       */
  /* ---------------------------------------------------------------------- */

  const vectorCount = kb.vectorCount;
  const { dimensions, indexOverheadMultiplier } = VECTOR_CONFIG;

  const float32RawGb =
    (vectorCount * dimensions * VECTOR_CONFIG.float32BytesPerDimension) / 1e9;
  const float32EffectiveGb = float32RawGb * indexOverheadMultiplier;

  const binaryRawGb =
    (vectorCount * dimensions * VECTOR_CONFIG.binaryBytesPerDimension) / 1e9;
  const binaryEffectiveGb = binaryRawGb * indexOverheadMultiplier;

  const searchUsd =
    (monthlyQueries / 1_000) * VECTOR_CONFIG.searchRatePer1kQueries;

  const vectorFullUsd = Math.max(
    VECTOR_CONFIG.activeFloorUsd,
    float32EffectiveGb * VECTOR_CONFIG.ramRatePerEffectiveGbMonth + searchUsd,
  );
  const vectorBinaryUsd = Math.max(
    VECTOR_CONFIG.activeFloorUsd,
    binaryEffectiveGb * VECTOR_CONFIG.ramRatePerEffectiveGbMonth + searchUsd,
  );

  // Binary is the default once the index is large enough to feel it, or
  // whenever the user is explicitly optimizing for cost.
  const activeVectorMode: "full" | "binary" =
    input.priority === "cost" || input.kbSize !== "small" ? "binary" : "full";
  const activeVectorUsd =
    activeVectorMode === "binary" ? vectorBinaryUsd : vectorFullUsd;

  const ramReductionPct = (1 - binaryRawGb / float32RawGb) * 100;
  const compressionRatio = float32RawGb / binaryRawGb;

  const vector: VectorBreakdown = {
    vectorCount,
    dimensions,
    indexOverheadMultiplier,
    float32RawGb,
    float32EffectiveGb,
    binaryRawGb,
    binaryEffectiveGb,
    ramReductionPct,
    compressionRatio,
    fullUsd: vectorFullUsd,
    binaryUsd: vectorBinaryUsd,
    activeUsd: activeVectorUsd,
    activeMode: activeVectorMode,
    savingsUsd: vectorFullUsd - vectorBinaryUsd,
  };

  /* ---------------------------------------------------------------------- */
  /* Layer 3 — Glue app & runtime stack                                     */
  /* ---------------------------------------------------------------------- */

  const ingestionUsd = GLUE_CONFIG.ingestionByKb[input.kbSize];
  const runtimeUsd = GLUE_CONFIG.runtimeByQueries[input.dailyQueries];
  const hostingUsd = GLUE_CONFIG.hostingUsd;
  const glueAppMonthlyUsd = ingestionUsd + runtimeUsd + hostingUsd;

  const glue: GlueBreakdown = {
    ingestionUsd,
    runtimeUsd,
    hostingUsd,
    monthlyUsd: glueAppMonthlyUsd,
  };

  /* ---------------------------------------------------------------------- */
  /* Run-rate + range                                                       */
  /* ---------------------------------------------------------------------- */

  const totalMonthlyUsd = Math.round(
    llmMonthlyUsd + activeVectorUsd + glueAppMonthlyUsd,
  );
  const lowEstimate = Math.round(totalMonthlyUsd * ESTIMATE_CONFIG.lowMultiplier);
  const highEstimate = Math.round(totalMonthlyUsd * ESTIMATE_CONFIG.highMultiplier);

  const estimateWithoutDiagnostics = {
    input,
    monthlyQueries,
    llmMonthlyUsd,
    vectorFullUsd,
    vectorBinaryUsd,
    activeVectorUsd,
    activeVectorMode,
    glueAppMonthlyUsd,
    totalMonthlyUsd,
    lowEstimate,
    highEstimate,
    inrMonthly: totalMonthlyUsd * inrRate,
    inrRate,
    promptCacheSavingsUsd: llm.cacheSavingsUsd,
    uncachedWithoutCacheUsd,
    ramReductionPct,
    llm,
    vector,
    glue,
  };

  return {
    ...estimateWithoutDiagnostics,
    diagnostics: buildDiagnostics(estimateWithoutDiagnostics),
  };
}

/* -------------------------------------------------------------------------- */
/* Urgency / bottleneck diagnostics                                           */
/* -------------------------------------------------------------------------- */

type EstimateDraft = Omit<RagEstimate, "diagnostics">;

const SEVERITY_RANK: Record<Severity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function buildDiagnostics(estimate: EstimateDraft): Diagnostic[] {
  const { input, llm, vector, totalMonthlyUsd } = estimate;
  const kb = KB_BY_VALUE[input.kbSize];
  const volume = QUERY_BY_VALUE[input.dailyQueries];
  const profile = PRIORITY_BY_VALUE[input.priority];

  const diagnostics: Diagnostic[] = [];

  /* Uncached context ------------------------------------------------------ */
  if (profile.cachedRatio <= 0.45) {
    const missPct = (1 - profile.cachedRatio) * 100;
    const gainPerTenPoints =
      llm.totalInputM * 0.1 * (profile.inputRate - profile.cachedInputRate);

    diagnostics.push({
      id: "cache-misses",
      severity: totalMonthlyUsd > 2_500 ? "high" : "medium",
      title: "Uncached context is inflating every query",
      detail: `${missPct.toFixed(0)}% of your input tokens are billed at the uncached rate ($${profile.inputRate}/M). Each 10-point lift in cache hit rate is worth about ${usd.format(
        gainPerTenPoints,
      )}/mo at this volume — start with stable system prompts and normalized retrieval prefixes.`,
    });
  }

  /* Binary recall --------------------------------------------------------- */
  if (
    input.priority === "accuracy" &&
    input.kbSize !== "small" &&
    vector.activeMode === "binary"
  ) {
    diagnostics.push({
      id: "binary-recall",
      severity: input.kbSize === "large" || input.dailyQueries === "heavy" ? "high" : "medium",
      title: "1-bit vectors need a rescoring layer to hold accuracy",
      detail: `Binary indexing compresses the index by ${vector.compressionRatio.toFixed(
        0,
      )}×, but pure Hamming search trades recall. At "Highest accuracy", budget for candidate rescoring (top 50–100 chunks) or keep a full-precision hot tier before this reaches users.`,
    });
  }

  /* Ingestion ------------------------------------------------------------- */
  if (input.kbSize === "large" || input.dailyQueries === "heavy") {
    const both = input.kbSize === "large" && input.dailyQueries === "heavy";
    diagnostics.push({
      id: "ingestion-pressure",
      severity: both ? "high" : "medium",
      title: "Ingestion and chunking will break before the model does",
      detail: `${kb.docsLabel} of source material at ${volume.monthlyLabel} makes stale chunks, duplicate embeddings, and sync lag the first thing users feel. Incremental sync + chunk versioning is the highest-leverage fix — not a bigger model.`,
    });
  }

  /* Large index, cold traffic -------------------------------------------- */
  if (input.kbSize === "large" && input.dailyQueries === "light") {
    diagnostics.push({
      id: "cold-index",
      severity: "medium",
      title: "Your index is heavier than your traffic",
      detail: `You would warm a ${formatStorage(
        vector.float32EffectiveGb,
      )} full-precision index for ${volume.monthlyLabel} queries. Keep the hot index small and retrieve cold shards on demand, or the index floor — not usage — sets the bill.`,
    });
  }

  /* Lean-stack recall ----------------------------------------------------- */
  if (input.priority === "cost") {
    diagnostics.push({
      id: "lean-evals",
      severity:
        input.kbSize === "large" || input.dailyQueries === "heavy" ? "medium" : "low",
      title: "Lean tiers need an eval harness, not vibes",
      detail:
        'Budget rates keep the run-rate low, but aggressive caching + 1-bit vectors can degrade edge cases silently. A 50-question golden set with a weekly regression is cheap insurance against a "cheap" stack that quietly stops answering correctly.',
    });
  }

  /* Balanced routing ------------------------------------------------------ */
  if (input.priority === "balanced" && totalMonthlyUsd > 1_200) {
    diagnostics.push({
      id: "model-routing",
      severity: "medium",
      title: "Model routing is your next lever",
      detail: `At ${usd.format(
        totalMonthlyUsd,
      )}/mo, route high-confidence retrievals to a budget model and reserve the mid-tier model for synthesis. Two-tier routing typically removes 25–40% of LLM spend without touching answer quality.`,
    });
  }

  /* Fallbacks — always leave the user with at least two concrete warnings -- */
  const fallbacks: Diagnostic[] = [
    {
      id: "glue-ceiling",
      severity: "low",
      title: "The glue code decides the ceiling",
      detail:
        "At this scale the bill is dominated by the app around the model — ingestion, retrieval orchestration, and evals. Keep those modular now so going 10× doesn't require a rewrite.",
    },
    {
      id: "rate-drift",
      severity: "low",
      title: "Rates move; the architecture shouldn't",
      detail:
        "Provider pricing changes quarterly. Keep token rates and vector assumptions in one config module (they already are) and re-run this estimate before every renewal.",
    },
  ];

  for (const fallback of fallbacks) {
    if (diagnostics.length >= 2) break;
    diagnostics.push(fallback);
  }

  return diagnostics
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
    .slice(0, 3);
}

/** Handy for tests / server-side validation. */
export const RAG_PRESET_VALUES = {
  kbSizes: ["small", "medium", "large"] as const,
  dailyQueries: ["light", "moderate", "heavy"] as const,
  priorities: ["cost", "balanced", "accuracy"] as const,
};

export function isRagInput(value: unknown): value is RagInput {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    (RAG_PRESET_VALUES.kbSizes as readonly unknown[]).includes(candidate.kbSize) &&
    (RAG_PRESET_VALUES.dailyQueries as readonly unknown[]).includes(candidate.dailyQueries) &&
    (RAG_PRESET_VALUES.priorities as readonly unknown[]).includes(candidate.priority)
  );
}

/** Small readable summary used by the API, emails, and logs. */
export function summarizeEstimate(estimate: RagEstimate): string {
  return [
    `Total: $${integer.format(estimate.totalMonthlyUsd)}/mo (range $${integer.format(
      estimate.lowEstimate,
    )}–$${integer.format(estimate.highEstimate)})`,
    `LLM + caching: $${integer.format(Math.round(estimate.llmMonthlyUsd))}/mo (cache saves $${integer.format(
      Math.round(estimate.promptCacheSavingsUsd),
    )})`,
    `Vector RAM + index: $${integer.format(Math.round(estimate.activeVectorUsd))}/mo (${estimate.activeVectorMode}, ${estimate.ramReductionPct.toFixed(
      1,
    )}% RAM reduction vs Float32)`,
    `Glue app + runtime: $${integer.format(Math.round(estimate.glueAppMonthlyUsd))}/mo`,
  ].join("\n");
}
