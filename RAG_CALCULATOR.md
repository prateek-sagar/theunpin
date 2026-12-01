# RAG & AI Architecture Cost & Urgency Calculator

A three-input, instant run-rate estimator for RAG stacks, built into theUnpin's
Vite site. Users pick knowledge-base scale, query volume, and architecture
priority; the page computes LLM + prompt-cache cost, vector RAM/index cost
(Float32 vs. 1-bit binary), and glue-app/runtime cost, then surfaces urgency
diagnostics and a lead-capture handoff.

## Where it lives

| File | Purpose |
| --- | --- |
| `src/config/ragPricingConfig.ts` | Presets, token rates, byte/quantization constants, glue baselines, INR rate, bottleneck options. **Tune pricing here.** |
| `src/lib/calculateRagEstimate.ts` | Pure calculation engine, TypeScript types, urgency diagnostics, input guard, summary helper. |
| `src/components/RagCalculator.jsx` | Three-input UI, run-rate summary, layer cards, Float32 vs. binary comparison, diagnostics, lead form. |
| `src/components/RagCalculator.css` | Dark console styling (navy surfaces, mint accent), responsive rules. |
| `server/ragLead.ts` | Framework-agnostic lead handler: validation, server-side estimate recompute, structured log, webhook forwarding, Resend email. |
| `api/rag-lead.ts` | Vercel Function entry point (`POST /api/rag-lead`). |
| `vite.config.js` | Mounts the same handler at `/api/rag-lead` during `vite dev` and `vite preview`. |

The component is already mounted in `src/App.jsx` between `<Services />` and
`<Capabilities />`, with a nav entry (`#calculator`) in
`src/components/Header.jsx`. The RAG service row also links to it
("Estimate this stack").

To mount it elsewhere, render `<RagCalculator />` inside any dark section
container. Keep the `id="calculator"` anchor if you want the nav link to work.

## Local development

```bash
npm install
npm run dev
```

`VITE_*` variables are read from `.env.local`. Copy `.env.example` and fill in
what you need:

```bash
cp .env.example .env.local
```

The lead form works in dev **and** preview with **no env vars**:
`vite.config.js` runs the real handler, which validates, recomputes the
estimate, and writes a structured `[rag-lead] …` log line. Email/webhook
delivery only kicks in once configured. Restart the server after editing
`server/ragLead.ts` (the handler is loaded with the Vite config).

## Environment variables

| Variable | Scope | Required | Notes |
| --- | --- | --- | --- |
| `RESEND_API_KEY` | Server | For email | Enables the notification + spec confirmation emails. |
| `RAG_LEAD_NOTIFY_EMAIL` | Server | No | Defaults to `contact@theunpin.in`. |
| `RAG_LEAD_FROM_EMAIL` | Server | No | Defaults to `theUnpin <contact@theunpin.in>`. Verify `contact@theunpin.in` in Resend before sending. |
| `RAG_LEAD_WEBHOOK_URL` | Server | No | JSON POST target for persistence (Sheets bridge, Zapier/Make, CRM). |
| `RAG_CALENDAR_URL` | Server | No | Optional booking link in the spec email. Blank falls back to `mailto:contact@theunpin.in`. |
| `VITE_CALENDAR_URL` | Client | No | Optional booking link in the confirmation state. Blank falls back to `mailto:contact@theunpin.in`. |
| `VITE_INR_RATE` | Client | No | Overrides the ₹/USD display rate (default `83.5`). |

This build uses **contact@theunpin.in** as the only project inbox. Lead
confirmations still go to the address the visitor submits, but everything
originating from the site (notifications, sender, fallback links) points at
`contact@theunpin.in`.

Server variables belong in the Vercel project settings, never in a `VITE_`
variable. Personal inboxes (Gmail, Yahoo, etc.) are accepted but flagged
`isPersonalEmail` in the payload and nudged in the UI — blocking them hurts
conversion without improving lead quality enough to justify it.

## API contract

`POST /api/rag-lead`

```json
{
  "workEmail": "founder@company.com",
  "companyOrRole": "Acme · CTO",
  "biggestBottleneck": "vector-ram",
  "input": { "kbSize": "medium", "dailyQueries": "moderate", "priority": "balanced" }
}
```

The server **ignores client-sent totals** and recomputes `calculateRagEstimate`
from `input`. Responses:

- `200` — `{ ok, leadId, receivedAt, estimate, delivery, message }`
- `400` — invalid email or calculator input
- `405` — non-POST
- `413` — body over 24 KB
- `429` — more than 8 submissions per IP per 10 minutes

`delivery.emailSent` tells the client whether to say "spec sent" or "estimate
logged, book the slot". Email/webhook failures are logged and returned as
warnings; the lead record is still written to the function log.

## Deploying on Vercel

Vercel auto-detects the Vite build and the root `api/` directory, so no
`vercel.json` is needed. `api/rag-lead.ts` uses Vercel's Web-standard function
signature:

```ts
export default { fetch: handleRagLead };
```

Set the server env vars in **Project → Settings → Environment Variables**, verify
`contact@theunpin.in` as the sender in Resend, and redeploy. If you deploy elsewhere (Netlify,
Cloudflare, a Node server), reuse `handleRagLead` from `server/ragLead.ts` in the
equivalent function adapter — the core is framework-agnostic.

For production lead durability, configure **at least one** of
`RESEND_API_KEY` or `RAG_LEAD_WEBHOOK_URL`. Without either, submissions are only
visible in function logs.

## Tuning the math

All assumptions are in `src/config/ragPricingConfig.ts`:

- **LLM**: per-priority input/cached/output tokens and per-1M token rates.
- **Vector**: 1,536 dimensions, 1.5× HNSW/metadata overhead, `$0.45` per
  effective GB/month, `$0.20` per 1k queries, `$25` active floor.
- **Glue app**: hosting floor + ingestion-by-KB + runtime-by-queries.
- **Presentation**: 30-day month, INR rate, `0.85×`–`1.25×` planning range.

Changing those values updates the UI, API validation, emails, and tests in one
place. `calculateRagEstimate` is pure and deterministic, so it can also be
unit-tested or reused in a sales spreadsheet.

## Quick sanity checks

The default scenario (medium KB, moderate volume, balanced) currently renders:

- Total ≈ **$1,639/mo** (range ≈ $1,393–$2,049)
- LLM + caching ≈ $1,439/mo, with ≈ $316/mo saved by prompt caching
- Vector index ≈ $30/mo after binary quantization
- Glue app + runtime ≈ $170/mo
- Binary indexing removes **96.9%** of raw vector bytes (32× compression)
