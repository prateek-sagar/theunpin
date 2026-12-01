/**
 * server/ragLead.ts
 * ---------------------------------------------------------------------------
 * Framework-agnostic lead intake for the RAG calculator.
 *
 * - Validates the lead + calculator inputs
 * - Recomputes the estimate server-side (never trusts client totals)
 * - Logs a structured record (acts as the persistence fallback)
 * - Forwards to an optional webhook (Sheets / Zapier / Notion / CRM)
 * - Sends a notification + spec confirmation through Resend when configured
 *
 * The exported `handleRagLead` uses the Web-standard Request/Response API so
 * the same code runs in a Vercel Function and in the local Vite dev server.
 */

import {
  BOTTLENECK_OPTIONS,
  CONTACT_EMAIL,
  PERSONAL_EMAIL_DOMAINS,
} from "../src/config/ragPricingConfig.ts";
import {
  calculateRagEstimate,
  isRagInput,
  summarizeEstimate,
  type RagEstimate,
  type RagInput,
} from "../src/lib/calculateRagEstimate.ts";

/* -------------------------------------------------------------------------- */
/* Config / env                                                               */
/* -------------------------------------------------------------------------- */

type Env = Record<string, string | undefined>;

interface LeadEnvironment extends Env {
  RESEND_API_KEY?: string;
  RAG_LEAD_NOTIFY_EMAIL?: string;
  RAG_LEAD_FROM_EMAIL?: string;
  RAG_LEAD_WEBHOOK_URL?: string;
  RAG_CALENDAR_URL?: string;
}

function getEnv(): LeadEnvironment {
  const scoped = globalThis as typeof globalThis & {
    process?: { env?: Env };
  };
  return (scoped.process?.env ?? {}) as LeadEnvironment;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const MAX_EMAIL_LENGTH = 254;
const MAX_TEXT_LENGTH = 160;
const MAX_BODY_BYTES = 24_000;

const RATE_LIMIT = {
  windowMs: 10 * 60 * 1000,
  max: 8,
} as const;

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function cleanText(value: unknown, maxLength = MAX_TEXT_LENGTH): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || "";
}

function isRateLimited(key: string, now = Date.now()): boolean {
  if (!key) return false;

  if (rateBuckets.size > 500) {
    for (const [bucketKey, bucket] of rateBuckets) {
      if (bucket.resetAt <= now) rateBuckets.delete(bucketKey);
    }
  }

  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_LIMIT.windowMs });
    return false;
  }

  bucket.count += 1;
  return bucket.count > RATE_LIMIT.max;
}

function makeLeadId(): string {
  const random =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `rag_${Date.now().toString(36)}_${random}`;
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const integer = new Intl.NumberFormat("en-US");

/* -------------------------------------------------------------------------- */
/* Email rendering                                                            */
/* -------------------------------------------------------------------------- */

interface LeadRecord {
  leadId: string;
  receivedAt: string;
  email: string;
  companyOrRole: string;
  biggestBottleneck: string;
  biggestBottleneckLabel: string;
  isPersonalEmail: boolean;
  input: RagInput;
  estimate: RagEstimate;
  userAgent: string;
  referer: string;
}

function renderSpecEmail(lead: LeadRecord, calendarUrl: string): string {
  const { estimate } = lead;
  const rows = [
    ["LLM API + prompt caching", usd.format(Math.round(estimate.llmMonthlyUsd))],
    ["Vector RAM + index", usd.format(Math.round(estimate.activeVectorUsd))],
    ["Glue app + runtime", usd.format(Math.round(estimate.glueAppMonthlyUsd))],
  ];

  const rowHtml = rows
    .map(
      ([label, value]) => `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #e2e8f0;color:#475569;font-size:14px;">${escapeHtml(
            label,
          )}</td>
          <td style="padding:10px 0;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:14px;font-weight:600;text-align:right;">${escapeHtml(
            value,
          )}</td>
        </tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;border:1px solid #e2e8f0;overflow:hidden;">
            <tr>
              <td style="background:#0b1120;padding:26px 28px;">
                <div style="color:#6ee7b7;font-size:11px;letter-spacing:2px;text-transform:uppercase;font-weight:700;">theUnpin</div>
                <div style="color:#f8fafc;font-size:22px;font-weight:700;margin-top:8px;line-height:1.25;">Your RAG architecture &amp; cost spec</div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#334155;">
                  Here is the estimate you generated, plus the three layers that make up the run-rate. Reply to this email with one architecture question and we will answer it directly.
                </p>

                <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:18px 20px;margin-bottom:22px;">
                  <div style="font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#047857;font-weight:700;">Estimated run-rate</div>
                  <div style="font-size:34px;font-weight:700;letter-spacing:-1px;color:#064e3b;margin-top:4px;">${usd.format(
                    estimate.totalMonthlyUsd,
                  )}<span style="font-size:15px;font-weight:500;color:#047857;"> / mo</span></div>
                  <div style="font-size:13px;color:#047857;margin-top:2px;">Planning range ${usd.format(
                    estimate.lowEstimate,
                  )} – ${usd.format(estimate.highEstimate)} / mo · ≈ ₹${integer.format(
                    Math.round(estimate.inrMonthly),
                  )} / mo</div>
                </div>

                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:22px;">
                  ${rowHtml}
                  <tr>
                    <td style="padding:12px 0 0;color:#0f172a;font-size:14px;font-weight:700;">Total</td>
                    <td style="padding:12px 0 0;color:#0f172a;font-size:14px;font-weight:700;text-align:right;">${usd.format(
                      estimate.totalMonthlyUsd,
                    )} / mo</td>
                  </tr>
                </table>

                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:4px 16px;margin-bottom:24px;">
                  <tr>
                    <td style="padding:12px 0;color:#64748b;font-size:13px;">Knowledge base</td>
                    <td style="padding:12px 0;color:#0f172a;font-size:13px;font-weight:600;text-align:right;">${integer.format(
                      estimate.vector.vectorCount,
                    )} chunks</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 0;border-top:1px solid #e2e8f0;color:#64748b;font-size:13px;">Query volume</td>
                    <td style="padding:12px 0;border-top:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:600;text-align:right;">${integer.format(
                      estimate.monthlyQueries,
                    )} / mo</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 0;border-top:1px solid #e2e8f0;color:#64748b;font-size:13px;">Index mode</td>
                    <td style="padding:12px 0;border-top:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:600;text-align:right;">${
                      estimate.activeVectorMode === "binary"
                        ? "Binary 1-bit + rescoring"
                        : "Float32 full precision"
                    }</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 0;border-top:1px solid #e2e8f0;color:#64748b;font-size:13px;">Prompt-cache savings</td>
                    <td style="padding:12px 0;border-top:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:600;text-align:right;">${usd.format(
                      Math.round(estimate.promptCacheSavingsUsd),
                    )} / mo</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 0;border-top:1px solid #e2e8f0;color:#64748b;font-size:13px;">Your bottleneck</td>
                    <td style="padding:12px 0;border-top:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(
                      lead.biggestBottleneckLabel,
                    )}</td>
                  </tr>
                </table>

                <div style="font-size:13px;color:#64748b;line-height:1.6;margin-bottom:20px;">
                  <strong style="color:#0f172a;">Top diagnostics</strong><br />
                  ${estimate.diagnostics
                    .map((diagnostic) => `• ${escapeHtml(diagnostic.title)}`)
                    .join("<br />")}
                </div>

                <a href="${escapeHtml(
                  calendarUrl,
                )}" style="display:inline-block;background:#34d399;color:#052e23;text-decoration:none;font-size:14px;font-weight:700;padding:13px 22px;border-radius:8px;">Book the 15-minute fix →</a>

                <p style="margin:24px 0 0;font-size:12px;color:#94a3b8;line-height:1.6;">
                  Estimate reference: ${escapeHtml(lead.leadId)}. Numbers are directional planning figures based on the inputs you selected, not a quote. Reply to this email if you want the assumptions adjusted.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function renderNotificationEmail(lead: LeadRecord): string {
  return `New RAG calculator lead

Email: ${lead.email}${lead.isPersonalEmail ? " (personal inbox)" : ""}
Company / role: ${lead.companyOrRole || "—"}
Bottleneck: ${lead.biggestBottleneckLabel}
Reference: ${lead.leadId}
Received: ${lead.receivedAt}
Page: ${lead.referer || "—"}
User agent: ${lead.userAgent || "—"}

Inputs: ${lead.input.kbSize} KB / ${lead.input.dailyQueries} volume / ${lead.input.priority} priority

${summarizeEstimate(lead.estimate)}

Diagnostics:
${lead.estimate.diagnostics.map((diagnostic) => `- [${diagnostic.severity}] ${diagnostic.title}`).join("\n")}
`;
}

/* -------------------------------------------------------------------------- */
/* Delivery                                                                   */
/* -------------------------------------------------------------------------- */

async function sendWithResend(
  env: LeadEnvironment,
  message: {
    to: string;
    subject: string;
    html: string;
    text: string;
    replyTo?: string;
  },
): Promise<void> {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not configured");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: env.RAG_LEAD_FROM_EMAIL || `theUnpin <${CONTACT_EMAIL}>`,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(message.replyTo ? { reply_to: message.replyTo } : {}),
    }),
    signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(8_000) : undefined,
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Resend responded ${response.status}: ${detail.slice(0, 300)}`);
  }
}

async function forwardToWebhook(env: LeadEnvironment, lead: LeadRecord): Promise<void> {
  const webhookUrl = env.RAG_LEAD_WEBHOOK_URL;
  if (!webhookUrl) throw new Error("RAG_LEAD_WEBHOOK_URL is not configured");

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      event: "rag_lead",
      leadId: lead.leadId,
      receivedAt: lead.receivedAt,
      email: lead.email,
      companyOrRole: lead.companyOrRole,
      biggestBottleneck: lead.biggestBottleneck,
      isPersonalEmail: lead.isPersonalEmail,
      input: lead.input,
      estimate: {
        totalMonthlyUsd: lead.estimate.totalMonthlyUsd,
        lowEstimate: lead.estimate.lowEstimate,
        highEstimate: lead.estimate.highEstimate,
        llmMonthlyUsd: Math.round(lead.estimate.llmMonthlyUsd),
        activeVectorUsd: Math.round(lead.estimate.activeVectorUsd),
        glueAppMonthlyUsd: Math.round(lead.estimate.glueAppMonthlyUsd),
        activeVectorMode: lead.estimate.activeVectorMode,
        monthlyQueries: lead.estimate.monthlyQueries,
        vectorCount: lead.estimate.vector.vectorCount,
        promptCacheSavingsUsd: Math.round(lead.estimate.promptCacheSavingsUsd),
        diagnostics: lead.estimate.diagnostics,
      },
    }),
    signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(8_000) : undefined,
  });

  if (!response.ok) {
    throw new Error(`Lead webhook responded ${response.status}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Handler                                                                    */
/* -------------------------------------------------------------------------- */

export async function handleRagLead(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return json({ ok: false, error: "Method not allowed. POST a JSON body." }, 405);
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return json({ ok: false, error: "Request body is too large." }, 413);
  }

  const clientIp = getClientIp(request);
  if (isRateLimited(clientIp)) {
    return json(
      { ok: false, error: "Too many submissions from this network. Try again in a few minutes." },
      429,
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected a JSON object");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "Could not read the submission. Please try again." }, 400);
  }

  /* --- Lead fields ------------------------------------------------------ */

  // `workEmail` is the documented field; `email` stays accepted for older clients.
  const rawEmail = cleanText(body.workEmail ?? body.email, MAX_EMAIL_LENGTH + 1);
  if (
    !rawEmail ||
    rawEmail.length > MAX_EMAIL_LENGTH ||
    !EMAIL_PATTERN.test(rawEmail) ||
    rawEmail.includes("..")
  ) {
    return json(
      { ok: false, error: "Enter a valid email address so we can send the spec." },
      400,
    );
  }

  const normalizedEmail = rawEmail.toLowerCase();
  const emailDomain = normalizedEmail.split("@")[1] ?? "";
  const isPersonalEmail = (PERSONAL_EMAIL_DOMAINS as readonly string[]).includes(emailDomain);

  const companyOrRole = cleanText(body.companyOrRole, 120);

  const bottleneckValues = BOTTLENECK_OPTIONS.map((option) => option.value);
  const rawBottleneck = typeof body.biggestBottleneck === "string" ? body.biggestBottleneck : "";
  const biggestBottleneck = (bottleneckValues as readonly string[]).includes(rawBottleneck)
    ? rawBottleneck
    : "not-sure";
  const biggestBottleneckLabel =
    BOTTLENECK_OPTIONS.find((option) => option.value === biggestBottleneck)?.label ??
    "Not sure yet";

  /* --- Calculator inputs ------------------------------------------------ */

  if (!isRagInput(body.input)) {
    return json(
      { ok: false, error: "The calculator inputs were missing or invalid. Re-select them and retry." },
      400,
    );
  }

  const estimate = calculateRagEstimate(body.input);
  const env = getEnv();

  const lead: LeadRecord = {
    leadId: makeLeadId(),
    receivedAt: new Date().toISOString(),
    email: normalizedEmail,
    companyOrRole,
    biggestBottleneck,
    biggestBottleneckLabel,
    isPersonalEmail,
    input: body.input,
    estimate,
    userAgent: cleanText(request.headers.get("user-agent") ?? "", 220),
    referer: cleanText(request.headers.get("referer") ?? "", 300),
  };

  const calendarUrl =
    env.RAG_CALENDAR_URL || `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("15-minute RAG architecture & cost fix")}`;

  /* --- Persistence fallback + structured log --------------------------- */

  const estimateSummary = {
    totalMonthlyUsd: estimate.totalMonthlyUsd,
    lowEstimate: estimate.lowEstimate,
    highEstimate: estimate.highEstimate,
    llmMonthlyUsd: Math.round(estimate.llmMonthlyUsd),
    activeVectorUsd: Math.round(estimate.activeVectorUsd),
    glueAppMonthlyUsd: Math.round(estimate.glueAppMonthlyUsd),
    activeVectorMode: estimate.activeVectorMode,
    monthlyQueries: estimate.monthlyQueries,
    vectorCount: estimate.vector.vectorCount,
    promptCacheSavingsUsd: Math.round(estimate.promptCacheSavingsUsd),
  };

  console.log(
    "[rag-lead]",
    JSON.stringify({
      event: "rag_lead",
      leadId: lead.leadId,
      receivedAt: lead.receivedAt,
      email: lead.email,
      companyOrRole: lead.companyOrRole,
      biggestBottleneck: lead.biggestBottleneck,
      isPersonalEmail: lead.isPersonalEmail,
      input: lead.input,
      estimate,
      userAgent: lead.userAgent,
      referer: lead.referer,
    }),
  );

  /* --- Forward / notify ------------------------------------------------- */

  const delivery = {
    emailConfigured: Boolean(env.RESEND_API_KEY),
    emailSent: false,
    webhookConfigured: Boolean(env.RAG_LEAD_WEBHOOK_URL),
    webhookSent: false,
    warnings: [] as string[],
  };

  const tasks: Promise<void>[] = [];

  if (env.RESEND_API_KEY) {
    const notifyEmail = env.RAG_LEAD_NOTIFY_EMAIL || CONTACT_EMAIL;

    tasks.push(
      (async () => {
        const results = await Promise.allSettled([
          sendWithResend(env, {
            to: notifyEmail,
            subject: `New RAG lead — ${usd.format(estimate.totalMonthlyUsd)}/mo · ${
              lead.biggestBottleneckLabel
            }`,
            html: `<pre style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;line-height:1.6;white-space:pre-wrap;">${escapeHtml(
              renderNotificationEmail(lead),
            )}</pre>`,
            text: renderNotificationEmail(lead),
            replyTo: lead.email,
          }),
          sendWithResend(env, {
            to: lead.email,
            subject: `Your RAG cost spec — ${usd.format(estimate.totalMonthlyUsd)}/mo run-rate`,
            html: renderSpecEmail(lead, calendarUrl),
            text: [
              "Your RAG architecture & cost spec",
              "",
              summarizeEstimate(estimate),
              "",
              `Knowledge base: ${integer.format(estimate.vector.vectorCount)} chunks`,
              `Query volume: ${integer.format(estimate.monthlyQueries)} / mo`,
              `Priority: ${lead.input.priority}`,
              `Bottleneck: ${lead.biggestBottleneckLabel}`,
              "",
              "Top diagnostics:",
              ...estimate.diagnostics.map((diagnostic) => `- ${diagnostic.title}`),
              "",
              `Book the 15-minute fix: ${calendarUrl}`,
              "",
              `Reference: ${lead.leadId}`,
            ].join("\n"),
            replyTo: notifyEmail,
          }),
        ]);

        const failures = results.filter(
          (result): result is PromiseRejectedResult => result.status === "rejected",
        );

        if (failures.length > 0) {
          const reasons = failures
            .map((failure) =>
              failure.reason instanceof Error ? failure.reason.message : String(failure.reason),
            )
            .join(" | ");
          throw new Error(reasons);
        }

        delivery.emailSent = true;
      })(),
    );
  }

  if (env.RAG_LEAD_WEBHOOK_URL) {
    tasks.push(
      (async () => {
        await forwardToWebhook(env, lead);
        delivery.webhookSent = true;
      })(),
    );
  }

  const results = await Promise.allSettled(tasks);
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      const message =
        result.reason instanceof Error ? result.reason.message : String(result.reason);
      delivery.warnings.push(
        index === 0 && env.RESEND_API_KEY
          ? "Email delivery failed — the lead was still logged."
          : "Webhook forwarding failed — the lead was still logged.",
      );
      console.error("[rag-lead] delivery failure:", message);
    }
  });

  return json({
    ok: true,
    leadId: lead.leadId,
    receivedAt: lead.receivedAt,
    estimate: estimateSummary,
    delivery,
    message: delivery.emailSent
      ? "Spec sent. Check your inbox."
      : "Estimate received and logged.",
  });
}

/** Default fetch handler for Vercel's Web-standard function signature. */
const ragLeadFunction = {
  fetch: handleRagLead,
};

export default ragLeadFunction;
