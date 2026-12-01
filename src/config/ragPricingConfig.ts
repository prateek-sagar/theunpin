/**
 * ragPricingConfig.ts
 * ---------------------------------------------------------------------------
 * Single source of truth for every number behind the RAG cost calculator.
 * Tweak presets, token rates, memory assumptions, or glue-app baselines here;
 * the calculation engine and UI pick the changes up automatically.
 *
 * All monetary values are USD unless explicitly noted.
 */

/* -------------------------------------------------------------------------- */
/* Knowledge-base scale presets                                               */
/* -------------------------------------------------------------------------- */

export const KB_OPTIONS = [
  {
    value: "small",
    label: "Small",
    docsLabel: "~2,500 docs",
    chunksLabel: "~37,500 chunks",
    docs: 2_500,
    vectorCount: 37_500,
  },
  {
    value: "medium",
    label: "Medium",
    docsLabel: "~50,000 docs",
    chunksLabel: "~750,000 chunks",
    docs: 50_000,
    vectorCount: 750_000,
  },
  {
    value: "large",
    label: "Large",
    docsLabel: "~500,000+ docs",
    chunksLabel: "~7,500,000+ chunks",
    docs: 500_000,
    vectorCount: 7_500_000,
  },
] as const;

export type KbSize = (typeof KB_OPTIONS)[number]["value"];
export type KbOption = (typeof KB_OPTIONS)[number];

/* -------------------------------------------------------------------------- */
/* Query-volume presets                                                       */
/* -------------------------------------------------------------------------- */

export const QUERY_OPTIONS = [
  {
    value: "light",
    label: "Light",
    dailyLabel: "~500 / day",
    monthlyLabel: "~15k / mo",
    dailyQueries: 500,
  },
  {
    value: "moderate",
    label: "Moderate",
    dailyLabel: "~5,000 / day",
    monthlyLabel: "~150k / mo",
    dailyQueries: 5_000,
  },
  {
    value: "heavy",
    label: "Heavy",
    dailyLabel: "~50,000 / day",
    monthlyLabel: "~1.5M / mo",
    dailyQueries: 50_000,
  },
] as const;

export type DailyQueries = (typeof QUERY_OPTIONS)[number]["value"];
export type QueryOption = (typeof QUERY_OPTIONS)[number];

/* -------------------------------------------------------------------------- */
/* Architecture priority — model tier, token shape, and per-1M token rates    */
/* -------------------------------------------------------------------------- */

export const PRIORITY_OPTIONS = [
  {
    value: "cost",
    label: "Lowest cost",
    tier: "Budget",
    description: "Lean models, aggressive caching, binary quantization",
    inputTokens: 1_800,
    cachedRatio: 0.65,
    outputTokens: 450,
    // Per 1M tokens
    inputRate: 0.25,
    cachedInputRate: 0.02,
    outputRate: 1.0,
  },
  {
    value: "balanced",
    label: "Balanced",
    tier: "Mid-tier",
    description: "Mid-tier model, moderate caching, balanced precision",
    inputTokens: 2_600,
    cachedRatio: 0.45,
    outputTokens: 650,
    inputRate: 2.0,
    cachedInputRate: 0.2,
    outputRate: 10.0,
  },
  {
    value: "accuracy",
    label: "Highest accuracy",
    tier: "Frontier",
    description: "Frontier model, richer context, fuller precision",
    inputTokens: 4_200,
    cachedRatio: 0.3,
    outputTokens: 900,
    inputRate: 8.0,
    cachedInputRate: 0.4,
    outputRate: 40.0,
  },
] as const;

export type Priority = (typeof PRIORITY_OPTIONS)[number]["value"];
export type PriorityOption = (typeof PRIORITY_OPTIONS)[number];

/* -------------------------------------------------------------------------- */
/* Vector index assumptions                                                   */
/* -------------------------------------------------------------------------- */

export const VECTOR_CONFIG = {
  /** Embedding dimensions (e.g. text-embedding-3-small). */
  dimensions: 1_536,
  /** HNSW graph, metadata, and index overhead applied on top of raw vectors. */
  indexOverheadMultiplier: 1.5,
  /** Bytes per dimension for full-precision Float32 embeddings. */
  float32BytesPerDimension: 4,
  /** Bytes per dimension for 1-bit binary quantization (1 bit = 0.125 bytes). */
  binaryBytesPerDimension: 0.125,
  /** Blended monthly RAM / index rate per effective GB. */
  ramRatePerEffectiveGbMonth: 0.45,
  /** Search + index baseline per 1,000 monthly queries. */
  searchRatePer1kQueries: 0.2,
  /** Minimum monthly vector spend for an active index. */
  activeFloorUsd: 25,
} as const;

/* -------------------------------------------------------------------------- */
/* Glue app & runtime stack                                                   */
/* -------------------------------------------------------------------------- */

export const GLUE_CONFIG = {
  /** Always-on compute + database/cache floor. */
  hostingUsd: 40,
  /** Ingestion, parsing, embedding updates, incremental sync. */
  ingestionByKb: {
    small: 18,
    medium: 70,
    large: 205,
  },
  /** Backend, retrieval/reranking orchestration, API, UI, observability. */
  runtimeByQueries: {
    light: 10,
    moderate: 60,
    heavy: 195,
  },
} as const;

/* -------------------------------------------------------------------------- */
/* Estimate presentation                                                      */
/* -------------------------------------------------------------------------- */

export const ESTIMATE_CONFIG = {
  daysPerMonth: 30,
  /** Approximate USD → INR rate used for the contextual note. */
  inrPerUsd: 83.5,
  /** Realistic planning range around the point estimate. */
  lowMultiplier: 0.85,
  highMultiplier: 1.25,
} as const;

/* -------------------------------------------------------------------------- */
/* Lead capture                                                               */
/* -------------------------------------------------------------------------- */

export const BOTTLENECK_OPTIONS = [
  { value: "token-costs", label: "Token costs & prompt caching" },
  { value: "vector-ram", label: "Vector RAM & index spend" },
  { value: "answer-quality", label: "Grounded answer quality / recall" },
  { value: "ingestion", label: "Ingestion, chunking & freshness" },
  { value: "latency", label: "Latency & reliability" },
  { value: "not-sure", label: "Not sure yet — find it for me" },
] as const;

export type Bottleneck = (typeof BOTTLENECK_OPTIONS)[number]["value"];

/** Free inboxes get a softer nudge, not a rejection — founders use Gmail too. */
export const PERSONAL_EMAIL_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "mail.com",
  "gmx.com",
  "yandex.com",
] as const;

export const CONTACT_EMAIL = "contact@theunpin.in";

/* -------------------------------------------------------------------------- */
/* Derived lookups                                                            */
/* -------------------------------------------------------------------------- */

export const KB_BY_VALUE: Record<KbSize, KbOption> = Object.fromEntries(
  KB_OPTIONS.map((option) => [option.value, option]),
) as Record<KbSize, KbOption>;

export const QUERY_BY_VALUE = Object.fromEntries(
  QUERY_OPTIONS.map((option) => [option.value, option]),
) as Record<DailyQueries, QueryOption>;

export const PRIORITY_BY_VALUE = Object.fromEntries(
  PRIORITY_OPTIONS.map((option) => [option.value, option]),
) as Record<Priority, PriorityOption>;
