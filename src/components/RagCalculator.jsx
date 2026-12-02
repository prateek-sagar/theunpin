import { useId, useMemo, useState } from "react";
import {
  BOTTLENECK_OPTIONS,
  CONTACT_EMAIL,
  KB_OPTIONS,
  PERSONAL_EMAIL_DOMAINS,
  PRIORITY_OPTIONS,
  QUERY_OPTIONS,
} from "../config/ragPricingConfig.ts";
import { calculateRagEstimate } from "../lib/calculateRagEstimate.ts";
import "./RagCalculator.css";

const DEFAULT_INPUT = {
  kbSize: "medium",
  dailyQueries: "moderate",
  priority: "balanced",
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const integer = new Intl.NumberFormat("en-US");

const configuredInrRate = Number(import.meta.env?.VITE_INR_RATE);
const inrRateOption =
  Number.isFinite(configuredInrRate) && configuredInrRate > 0
    ? configuredInrRate
    : undefined;

const CALENDAR_URL =
  import.meta.env?.VITE_CALENDAR_URL?.trim() ||
  `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("15-minute RAG architecture & cost fix")}`;
const CALENDAR_IS_EXTERNAL = /^https?:\/\//i.test(CALENDAR_URL);

const SEVERITY_LABEL = {
  high: "High impact",
  medium: "Watch",
  low: "Note",
};

function formatStorage(gb) {
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(1, Math.round(gb * 1_000))} MB`;
}

function formatRate(value) {
  return Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1);
}

function SelectorGroup({ legend, hint, name, value, options, onChange, getMeta, getTag }) {
  return (
    <fieldset className="calc-field">
      <legend className="calc-field-legend">{legend}</legend>
      <p className="calc-field-hint">{hint}</p>
      <div className="calc-options">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <label
              key={option.value}
              className={`calc-option${selected ? " is-selected" : ""}`}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={selected}
                onChange={() => onChange(name, option.value)}
              />
              <span className="calc-option-radio" aria-hidden="true" />
              <span className="calc-option-copy">
                <span className="calc-option-title">
                  {option.label}
                  {getTag ? <span className="calc-option-tag">{getTag(option)}</span> : null}
                </span>
                <span className="calc-option-meta">{getMeta(option)}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function CheckIcon() {
  return (
    <svg className="calc-check" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d="M4.5 10.5 8 14l7.5-8" fill="none" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

export default function RagCalculator() {
  const [input, setInput] = useState(DEFAULT_INPUT);
  const [form, setForm] = useState({
    email: "",
    companyOrRole: "",
    biggestBottleneck: "token-costs",
  });
  const [fieldError, setFieldError] = useState("");
  const [submitState, setSubmitState] = useState({
    status: "idle",
    message: "",
    email: "",
    leadId: "",
    emailSent: false,
  });

  const emailId = useId();
  const companyId = useId();
  const bottleneckId = useId();

  const estimate = useMemo(
    () => calculateRagEstimate(input, { inrRate: inrRateOption }),
    [input],
  );

  const activeVectorGb =
    estimate.vector.activeMode === "binary"
      ? estimate.vector.binaryEffectiveGb
      : estimate.vector.float32EffectiveGb;

  const mixTotal =
    estimate.llmMonthlyUsd + estimate.activeVectorUsd + estimate.glueAppMonthlyUsd;

  const mix = [
    {
      key: "llm",
      label: "LLM & caching",
      value: estimate.llmMonthlyUsd,
      className: "is-llm",
    },
    {
      key: "vector",
      label: "Vector RAM",
      value: estimate.activeVectorUsd,
      className: "is-vector",
    },
    {
      key: "glue",
      label: "Glue app",
      value: estimate.glueAppMonthlyUsd,
      className: "is-glue",
    },
  ];

  const layers = [
    {
      index: "01",
      title: "LLM & caching",
      value: estimate.llmMonthlyUsd,
      detail: `${integer.format(estimate.monthlyQueries)} queries · ${integer.format(
        estimate.llm.inputTokens,
      )} in / ${integer.format(estimate.llm.outputTokens)} out tokens`,
      foot: `Prompt caching saves ${usd.format(
        Math.round(estimate.promptCacheSavingsUsd),
      )}/mo`,
    },
    {
      index: "02",
      title: "Vector RAM & index",
      value: estimate.activeVectorUsd,
      detail: `${formatStorage(activeVectorGb)} effective · ${
        estimate.vector.activeMode === "binary" ? "1-bit binary" : "Float32 precision"
      }`,
      foot:
        estimate.vector.activeMode === "binary"
          ? `Full precision would cost ${usd.format(
              Math.round(estimate.vector.fullUsd),
            )}/mo`
          : `Binary could cut vector RAM by ${estimate.ramReductionPct.toFixed(1)}%`,
    },
    {
      index: "03",
      title: "Glue app & runtime",
      value: estimate.glueAppMonthlyUsd,
      detail: `Ingestion ${usd.format(
        estimate.glue.ingestionUsd,
      )} · Runtime ${usd.format(estimate.glue.runtimeUsd)} · Hosting ${usd.format(
        estimate.glue.hostingUsd,
      )}`,
      foot: "Sync workers, orchestration, API/UI, observability",
    },
  ];

  const binaryBarWidth = Math.max(
    2,
    (estimate.vector.binaryEffectiveGb / estimate.vector.float32EffectiveGb) * 100,
  );

  let compareNote;
  if (estimate.vector.activeMode === "full") {
    compareNote =
      "At this scale, the Float32 index stays inside the $25 floor tier, so full precision is effectively free. Binary becomes the real lever once the knowledge base grows.";
  } else if (input.priority === "accuracy") {
    compareNote =
      "Binary search is a recall trade, not a free lunch. Pair 1-bit candidates with float rescoring (top 50–100) and an eval set before this reaches users — that is what keeps “highest accuracy” honest.";
  } else {
    compareNote =
      "Keep full-precision vectors on disk for rescoring: search the binary index, then rerank the shortlist. You get the memory win without shipping a visible recall drop.";
  }

  const calendarLinkProps = CALENDAR_IS_EXTERNAL
    ? { target: "_blank", rel: "noreferrer" }
    : {};

  const trimmedEmail = form.email.trim();
  const emailDomain = trimmedEmail.includes("@")
    ? trimmedEmail.split("@").pop()?.toLowerCase() ?? ""
    : "";
  const isPersonalEmail = PERSONAL_EMAIL_DOMAINS.includes(emailDomain);

  function setPreset(name, value) {
    setInput((current) => ({ ...current, [name]: value }));
  }

  function setField(name, value) {
    setForm((current) => ({ ...current, [name]: value }));
    if (name === "email" && fieldError) setFieldError("");
    if (submitState.status === "error") {
      setSubmitState((current) => ({ ...current, status: "idle", message: "" }));
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitState.status === "submitting") return;

    const email = trimmedEmail;
    if (!email || email.length > 254 || !EMAIL_PATTERN.test(email) || email.includes("..")) {
      setFieldError("Enter a valid email so we can send the spec.");
      return;
    }

    setFieldError("");
    setSubmitState({ status: "submitting", message: "", email: "", leadId: "", emailSent: false });

    try {
      const response = await fetch("/api/rag-lead", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workEmail: email,
          companyOrRole: form.companyOrRole,
          biggestBottleneck: form.biggestBottleneck,
          input,
          estimate: {
            totalMonthlyUsd: estimate.totalMonthlyUsd,
            lowEstimate: estimate.lowEstimate,
            highEstimate: estimate.highEstimate,
            llmMonthlyUsd: Math.round(estimate.llmMonthlyUsd),
            activeVectorUsd: Math.round(estimate.activeVectorUsd),
            glueAppMonthlyUsd: Math.round(estimate.glueAppMonthlyUsd),
            activeVectorMode: estimate.activeVectorMode,
          },
        }),
      });

      let data = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }

      if (!response.ok || !data.ok) {
        throw new Error(
          data?.error ||
            "We couldn't submit the estimate right now. Please try again, or email us directly.",
        );
      }

      setSubmitState({
        status: "success",
        message: data.message ?? "Estimate received.",
        email,
        leadId: data.leadId ?? "",
        emailSent: Boolean(data.delivery?.emailSent),
      });
    } catch (error) {
      setSubmitState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Something went wrong. Please try again, or email us directly.",
        email: "",
        leadId: "",
        emailSent: false,
      });
    }
  }

  function resetForm() {
    setSubmitState({ status: "idle", message: "", email: "", leadId: "", emailSent: false });
    setFieldError("");
  }

  return (
    <section
      className="section section-dark rag-calculator"
      id="calculator"
      aria-labelledby="rag-calculator-title"
    >
      <div className="container">
        <div className="calc-head">
          <div className="calc-head-copy">
            <p className="eyebrow">RAG cost &amp; urgency calculator</p>
            <h2 id="rag-calculator-title">What should this RAG stack actually cost?</h2>
            <p>
              Pick three inputs. Get a transparent monthly run-rate across the model, the vector
              index, and the glue code around them — plus the bottlenecks we would fix first.
            </p>
          </div>
          <aside className="calc-head-aside">
            <p className="calc-aside-label">What gets modeled</p>
            <ul>
              <li>LLM tokens + prompt-cache savings</li>
              <li>Float32 vs. binary vector RAM</li>
              <li>Ingestion, runtime &amp; hosting floor</li>
            </ul>
            <p className="calc-aside-foot">Live math. No signup to see the number.</p>
          </aside>
        </div>

        <div className="calc-console">
          <div className="calc-console-bar" aria-hidden="true">
            <span className="calc-console-path">estimate.run</span>
            <span className="calc-console-status">
              <span className="calc-live-dot" /> live model
            </span>
          </div>

          <div className="calc-console-body">
            {/* ---------------------------------------------------------- */}
            {/* Inputs                                                     */}
            {/* ---------------------------------------------------------- */}
            <div className="calc-inputs">
              <SelectorGroup
                legend="Knowledge base scale"
                hint="How much source material the retriever has to cover."
                name="kbSize"
                value={input.kbSize}
                options={KB_OPTIONS}
                onChange={setPreset}
                getMeta={(option) => `${option.docsLabel} · ${option.chunksLabel}`}
              />
              <SelectorGroup
                legend="Daily query volume"
                hint="User questions, agent turns, and automated retrievals."
                name="dailyQueries"
                value={input.dailyQueries}
                options={QUERY_OPTIONS}
                onChange={setPreset}
                getMeta={(option) => `${option.dailyLabel} · ${option.monthlyLabel}`}
              />
              <SelectorGroup
                legend="Architecture priority"
                hint="Where you want the system to spend its budget."
                name="priority"
                value={input.priority}
                options={PRIORITY_OPTIONS}
                onChange={setPreset}
                getMeta={(option) => option.description}
                getTag={(option) => option.tier}
              />
            </div>

            {/* ---------------------------------------------------------- */}
            {/* Executive run-rate                                         */}
            {/* ---------------------------------------------------------- */}
            <div className="calc-runrate">
              <div className="calc-runrate-main">
                <p className="calc-label">Estimated monthly run-rate</p>
                <p className="calc-total">
                  {usd.format(estimate.totalMonthlyUsd)}
                  <span>/mo</span>
                </p>
                <p className="calc-range">
                  Planning range {usd.format(estimate.lowEstimate)} –{" "}
                  {usd.format(estimate.highEstimate)} / mo
                </p>
                <p className="calc-inr">
                  ≈ {inr.format(Math.round(estimate.inrMonthly))}/mo · at ₹
                  {formatRate(estimate.inrRate)}/USD
                </p>

                <div
                  className="calc-mix"
                  role="img"
                  aria-label={`Cost mix: LLM and caching ${usd.format(
                    Math.round(estimate.llmMonthlyUsd),
                  )}, vector index ${usd.format(
                    Math.round(estimate.activeVectorUsd),
                  )}, glue app ${usd.format(Math.round(estimate.glueAppMonthlyUsd))}`}
                >
                  {mix.map((item) => (
                    <span
                      key={item.key}
                      className={`calc-mix-segment ${item.className}`}
                      style={{ width: `${(item.value / mixTotal) * 100}%` }}
                      title={`${item.label}: ${usd.format(Math.round(item.value))}/mo`}
                    />
                  ))}
                </div>
                <ul className="calc-mix-legend">
                  {mix.map((item) => (
                    <li key={item.key}>
                      <span className={`calc-dot ${item.className}`} aria-hidden="true" />
                      {item.label}
                    </li>
                  ))}
                </ul>
              </div>

              <dl className="calc-runrate-stats">
                <div>
                  <dt>Prompt cache saves</dt>
                  <dd>{usd.format(Math.round(estimate.promptCacheSavingsUsd))}/mo</dd>
                </div>
                <div>
                  <dt>1-bit RAM reduction</dt>
                  <dd>{estimate.ramReductionPct.toFixed(1)}%</dd>
                </div>
                <div>
                  <dt>Active index mode</dt>
                  <dd>
                    {estimate.activeVectorMode === "binary"
                      ? "Binary 1-bit + rescoring"
                      : "Float32 full precision"}
                  </dd>
                </div>
              </dl>
            </div>

            {/* ---------------------------------------------------------- */}
            {/* Layer breakdown                                            */}
            {/* ---------------------------------------------------------- */}
            <div className="calc-layers">
              {layers.map((layer) => (
                <div className="calc-layer" key={layer.index}>
                  <div className="calc-layer-head">
                    <span className="calc-layer-index">{layer.index}</span>
                    <h3 className="calc-layer-title">{layer.title}</h3>
                  </div>
                  <p className="calc-layer-value">
                    {usd.format(Math.round(layer.value))}
                    <span>/mo</span>
                  </p>
                  <p className="calc-layer-detail">{layer.detail}</p>
                  <p className="calc-layer-foot">{layer.foot}</p>
                </div>
              ))}
            </div>

            {/* ---------------------------------------------------------- */}
            {/* Comparison + urgency                                       */}
            {/* ---------------------------------------------------------- */}
            <div className="calc-insights">
              <section className="calc-panel calc-compare" aria-labelledby="calc-compare-title">
                <div className="calc-panel-head">
                  <div>
                    <p className="calc-label">Index footprint</p>
                    <h3 id="calc-compare-title">Float32 vs. binary indexing</h3>
                  </div>
                  <span className="calc-badge">
                    {estimate.vector.compressionRatio.toFixed(0)}× raw compression
                  </span>
                </div>

                <div className="calc-compare-grid">
                  <div className="calc-compare-col">
                    <div className="calc-compare-col-head">
                      <span>Float32 · full precision</span>
                      <strong>{usd.format(Math.round(estimate.vector.fullUsd))}/mo</strong>
                    </div>
                    <div className="calc-track" aria-hidden="true">
                      <span className="calc-track-fill is-float" style={{ width: "100%" }} />
                    </div>
                    <dl className="calc-mini-stats">
                      <div>
                        <dt>Raw vectors</dt>
                        <dd>{formatStorage(estimate.vector.float32RawGb)}</dd>
                      </div>
                      <div>
                        <dt>Effective RAM</dt>
                        <dd>{formatStorage(estimate.vector.float32EffectiveGb)}</dd>
                      </div>
                      <div>
                        <dt>Monthly cost</dt>
                        <dd>{usd.format(Math.round(estimate.vector.fullUsd))}</dd>
                      </div>
                    </dl>
                  </div>

                  <div className="calc-compare-col is-binary">
                    <div className="calc-compare-col-head">
                      <span>Binary · 1-bit + rescoring</span>
                      <strong>{usd.format(Math.round(estimate.vector.binaryUsd))}/mo</strong>
                    </div>
                    <div className="calc-track" aria-hidden="true">
                      <span
                        className="calc-track-fill is-binary"
                        style={{ width: `${binaryBarWidth}%` }}
                      />
                    </div>
                    <dl className="calc-mini-stats">
                      <div>
                        <dt>Raw vectors</dt>
                        <dd>{formatStorage(estimate.vector.binaryRawGb)}</dd>
                      </div>
                      <div>
                        <dt>Effective RAM</dt>
                        <dd>{formatStorage(estimate.vector.binaryEffectiveGb)}</dd>
                      </div>
                      <div>
                        <dt>Monthly cost</dt>
                        <dd>{usd.format(Math.round(estimate.vector.binaryUsd))}</dd>
                      </div>
                    </dl>
                  </div>
                </div>

                <p className="calc-panel-note">{compareNote}</p>
              </section>

              <section className="calc-panel calc-urgency" aria-labelledby="calc-urgency-title">
                <div className="calc-panel-head">
                  <div>
                    <p className="calc-label">Urgency diagnostics</p>
                    <h3 id="calc-urgency-title">What will bite first</h3>
                  </div>
                  <span className="calc-badge is-quiet">
                    {estimate.diagnostics.length} targeted
                  </span>
                </div>

                <ul className="calc-alerts">
                  {estimate.diagnostics.map((diagnostic) => (
                    <li
                      key={diagnostic.id}
                      className={`calc-alert is-${diagnostic.severity}`}
                    >
                      <span className="calc-alert-marker" aria-hidden="true" />
                      <div>
                        <div className="calc-alert-top">
                          <h4>{diagnostic.title}</h4>
                          <span className="calc-alert-severity">
                            {SEVERITY_LABEL[diagnostic.severity]}
                          </span>
                        </div>
                        <p>{diagnostic.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            </div>

            {/* ---------------------------------------------------------- */}
            {/* Lead capture                                               */}
            {/* ---------------------------------------------------------- */}
            <section className="calc-lead" aria-labelledby="calc-lead-title">
              <div className="calc-lead-copy">
                <p className="eyebrow">Next step</p>
                <h3 id="calc-lead-title">Turn this estimate into a fix plan.</h3>
                <p>
                  Get a copy of your three-layer estimate and an optional 15-minute call to discuss what you're trying to build.
                </p>
                <ul>
                  <li>
                    <CheckIcon /> The three-layer estimate with your assumptions
                  </li>
                  <li>
                    <CheckIcon /> The first 2–3 fixes we would ship to cut spend
                  </li>
                  <li>
                    <CheckIcon /> A 15-minute call, with the math already done
                  </li>
                </ul>
              </div>

              <div className="calc-lead-form-wrap">
                {submitState.status === "success" ? (
                  <div className="calc-lead-success" role="status" aria-live="polite">
                    <span className="calc-success-mark" aria-hidden="true">
                      <CheckIcon />
                    </span>
                    <h4>
                      {submitState.emailSent
                        ? "Your spec is on the way."
                        : "Your estimate is locked in."}
                    </h4>
                    <p>
                      {submitState.emailSent
                        ? "We sent the breakdown to "
                        : "We logged this scenario for "}
                      <strong>{submitState.email}</strong>
                      {submitState.emailSent
                        ? ". Check your inbox (and spam) in the next minute."
                        : ". Email delivery is still being wired up, so book the slot below and we'll bring the spec."}
                    </p>
                    <div className="calc-success-actions">
                      <a className="btn btn-primary" href={CALENDAR_URL} {...calendarLinkProps}>
                        Book the 15-minute fix
                      </a>
                      <button type="button" className="btn btn-ghost" onClick={resetForm}>
                        Run another scenario
                      </button>
                    </div>
                    {submitState.leadId ? (
                      <p className="calc-fineprint">Reference: {submitState.leadId}</p>
                    ) : null}
                  </div>
                ) : (
                  <form className="calc-form" onSubmit={handleSubmit} noValidate>
                    <div className="calc-form-row">
                      <div className="calc-form-field is-full">
                        <label htmlFor={emailId}>Work email</label>
                        <input
                          id={emailId}
                          name="email"
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          placeholder="you@company.com"
                          maxLength={254}
                          value={form.email}
                          onChange={(event) => setField("email", event.target.value)}
                          aria-invalid={Boolean(fieldError)}
                          aria-describedby={
                            fieldError ? `${emailId}-error` : isPersonalEmail ? `${emailId}-hint` : undefined
                          }
                          required
                        />
                        {fieldError ? (
                          <p className="calc-form-error" id={`${emailId}-error`} role="alert">
                            {fieldError}
                          </p>
                        ) : isPersonalEmail ? (
                          <p className="calc-form-hint" id={`${emailId}-hint`}>
                            Personal inbox works — a work email gets a more tailored spec.
                          </p>
                        ) : null}
                      </div>

                      <div className="calc-form-field">
                        <label htmlFor={companyId}>
                          Company or role <span>optional</span>
                        </label>
                        <input
                          id={companyId}
                          name="companyOrRole"
                          type="text"
                          autoComplete="organization"
                          placeholder="Acme · Head of Engineering"
                          maxLength={120}
                          value={form.companyOrRole}
                          onChange={(event) => setField("companyOrRole", event.target.value)}
                        />
                      </div>

                      <div className="calc-form-field">
                        <label htmlFor={bottleneckId}>Biggest bottleneck</label>
                        <select
                          id={bottleneckId}
                          name="biggestBottleneck"
                          value={form.biggestBottleneck}
                          onChange={(event) => setField("biggestBottleneck", event.target.value)}
                        >
                          {BOTTLENECK_OPTIONS.map((option) => (
                            <option value={option.value} key={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {submitState.status === "error" ? (
                      <p className="calc-submit-error" role="alert">
                        {submitState.message}{" "}
                        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
                      </p>
                    ) : null}

                    <button
                      type="submit"
                      className="calc-submit"
                      disabled={submitState.status === "submitting"}
                    >
                      {submitState.status === "submitting" ? (
                        <>
                          <span className="calc-spinner" aria-hidden="true" />
                          Sending the spec…
                        </>
                      ) : (
                        <>
                          Send Me the Architecture Spec
                          <span aria-hidden="true">→</span>
                        </>
                      )}
                    </button>

                    <p className="calc-fineprint">
                      No newsletter. One reply from a human, tied to this estimate.
                    </p>
                  </form>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    </section>
  );
}
