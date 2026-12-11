"use node";

/**
 * Langfuse tracing for the evaluation pipeline.
 *
 * Langfuse Cloud only takes traces over OpenTelemetry (its older batch
 * ingestion API was removed on 2026-11-16), so this module builds OTLP/JSON
 * spans by hand and POSTs them to `${LANGFUSE_BASE_URL}/api/public/otel/v1/traces`
 * with the same headers the official Langfuse JS SDK sends. No OpenTelemetry
 * SDK is involved: spans are kept in memory during the action and sent in one
 * request by `flush()`, which every action awaits before it returns.
 *
 * Tracing must never break or slow an evaluation:
 *  - with no keys set, every call is a no-op;
 *  - nothing here throws: recording and flushing swallow every error;
 *  - `flush()` gives up after FLUSH_TIMEOUT_MS and is called only after the
 *    student's result is saved.
 *
 * Env (Convex deployment):
 *  LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY   both needed, or tracing is off
 *  LANGFUSE_BASE_URL (or LANGFUSE_BASEURL)    default https://cloud.langfuse.com
 *  LANGFUSE_CAPTURE_CONTENT                   "on" (default) sends prompts, the student's
 *                                             answer text and feedback; "off" sends metrics only
 *  LANGFUSE_TRACING_ENVIRONMENT               e.g. "development" / "production"
 *
 * Structure (kept stable for datasets and prompt versions later):
 *  - one trace per evaluation run, id derived from the evaluation id and
 *    when it was queued, so the judge (a separate action) joins the same trace;
 *  - session id = the batch id for answers from one sheet (or the evaluation id),
 *    so a batch's answers and its detection step sit together in Langfuse;
 *  - user id = the Convex user id (no names or emails);
 *  - metadata evaluation_id / batch_id / prompt_version on every span, so a
 *    trace can later be linked to a dataset item by evaluation id.
 */

import { createHash } from "node:crypto";

const FLUSH_TIMEOUT_MS = 5_000;
/** Longest string sent for any one input/output attribute. */
const MAX_CONTENT_CHARS = 60_000;

// ---------------------------------------------------------------------------
// Prices (USD per 1M tokens) used for the cost of each step. Estimates from the
// public price pages on 2026-12-11; Langfuse shows exactly what we send here.
// ---------------------------------------------------------------------------
type Price = { input: number; output: number; cacheRead: number; cacheWrite?: number };

const CLAUDE_PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
/** Claude's web search tool: $10 per 1,000 searches, on top of tokens. */
export const WEB_SEARCH_FEE_USD = 0.01;

function geminiPrice(model: string): Price | null {
  if (!model.startsWith("gemini-3.8-flash")) return null;
  // Introductory price through 2026-12-31; Google doubles it from 2027-01-01.
  const doubled = Date.now() >= Date.UTC(2027, 0, 1);
  const k = doubled ? 2 : 1;
  return { input: 0.75 * k, output: 3.75 * k, cacheRead: 0.075 * k };
}

function priceFor(model: string): Price | null {
  if (model.startsWith("gemini")) return geminiPrice(model);
  // Strip any date suffix the API echoes back.
  const key = Object.keys(CLAUDE_PRICES).find((k) => model === k || model.startsWith(`${k}-2`));
  return key ? CLAUDE_PRICES[key] : null;
}

/** Token counts for one model call, in the names Langfuse shows. */
export type Usage = {
  input: number;
  output: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  /** Gemini thinking tokens (billed as output; already included in `output`). */
  reasoning_tokens?: number;
  web_search_requests?: number;
};

export function costOf(model: string, u: Usage): Record<string, number> | undefined {
  const p = priceFor(model);
  if (!p) return undefined;
  const m = 1_000_000;
  const cost: Record<string, number> = {
    input: (u.input * p.input) / m,
    output: (u.output * p.output) / m,
  };
  if (u.cache_read_input_tokens) cost.cache_read_input_tokens = (u.cache_read_input_tokens * p.cacheRead) / m;
  if (u.cache_creation_input_tokens) cost.cache_creation_input_tokens = (u.cache_creation_input_tokens * (p.cacheWrite ?? p.input)) / m;
  if (u.web_search_requests) cost.web_search = u.web_search_requests * WEB_SEARCH_FEE_USD;
  cost.total = Object.values(cost).reduce((a, b) => a + b, 0);
  return cost;
}

/** Usage from a Claude message (`message.usage`). `input` is uncached input only. */
export function claudeUsage(usage: unknown): Usage {
  const u = (usage ?? {}) as {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    server_tool_use?: { web_search_requests?: number | null } | null;
  };
  const out: Usage = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0 };
  if (u.cache_read_input_tokens) out.cache_read_input_tokens = u.cache_read_input_tokens;
  if (u.cache_creation_input_tokens) out.cache_creation_input_tokens = u.cache_creation_input_tokens;
  if (u.server_tool_use?.web_search_requests) out.web_search_requests = u.server_tool_use.web_search_requests;
  return out;
}

/** Usage from a Gemini response (`response.usageMetadata`). Thinking tokens are billed as output. */
export function geminiUsage(meta: unknown): Usage {
  const m = (meta ?? {}) as {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
    thoughtsTokenCount?: number;
    toolUsePromptTokenCount?: number;
  };
  const cached = m.cachedContentTokenCount ?? 0;
  const out: Usage = {
    input: Math.max(0, (m.promptTokenCount ?? 0) + (m.toolUsePromptTokenCount ?? 0) - cached),
    output: (m.candidatesTokenCount ?? 0) + (m.thoughtsTokenCount ?? 0),
  };
  if (cached) out.cache_read_input_tokens = cached;
  if (m.thoughtsTokenCount) out.reasoning_tokens = m.thoughtsTokenCount;
  return out;
}

/** Short stable hash of prompt text, used as the prompt version tag. */
export function promptVersion(...parts: string[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 8);
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
type Config = { endpoint: string; auth: string; publicKey: string; captureContent: boolean; environment?: string };

function clean(v: string | undefined): string {
  return (v ?? "").trim().replace(/^["']|["']$/g, "");
}

function readConfig(): Config | null {
  const publicKey = clean(process.env.LANGFUSE_PUBLIC_KEY);
  const secretKey = clean(process.env.LANGFUSE_SECRET_KEY);
  if (!publicKey || !secretKey) return null;
  const base = (clean(process.env.LANGFUSE_BASE_URL) || clean(process.env.LANGFUSE_BASEURL) || clean(process.env.LANGFUSE_HOST) || "https://cloud.langfuse.com").replace(/\/+$/, "");
  const capture = clean(process.env.LANGFUSE_CAPTURE_CONTENT).toLowerCase();
  return {
    endpoint: `${base}/api/public/otel/v1/traces`,
    auth: `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`,
    publicKey,
    captureContent: !["off", "false", "0", "no"].includes(capture),
    environment: clean(process.env.LANGFUSE_TRACING_ENVIRONMENT) || undefined,
  };
}

// ---------------------------------------------------------------------------
// OTLP/JSON span building
// ---------------------------------------------------------------------------
type AttrValue = string | number | boolean | string[];
type OtlpValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean }
  | { arrayValue: { values: { stringValue: string }[] } };

function otlpValue(v: AttrValue): OtlpValue {
  if (Array.isArray(v)) return { arrayValue: { values: v.map((s) => ({ stringValue: s })) } };
  if (typeof v === "boolean") return { boolValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v };
  return { stringValue: v };
}

function hexId(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hashId(seed: string, hexChars: number): string {
  return createHash("sha256").update(seed).digest("hex").slice(0, hexChars);
}

function nanos(ms: number): string {
  return `${BigInt(Math.round(ms)) * BigInt(1_000_000)}`;
}

function json(value: unknown): string {
  let s: string;
  try {
    s = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    s = String(value);
  }
  if (s === undefined) return "";
  return s.length > MAX_CONTENT_CHARS ? `${s.slice(0, MAX_CONTENT_CHARS)}… [cut, ${s.length} chars in all]` : s;
}

type RecordedSpan = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startMs: number;
  endMs: number;
  attributes: Record<string, AttrValue>;
  error?: string;
};

export type ObservationType = "span" | "generation" | "event" | "agent" | "tool" | "chain" | "retriever" | "evaluator";

export type EndOptions = {
  /** Shown only when LANGFUSE_CAPTURE_CONTENT is on. */
  output?: unknown;
  /** Kept even with content capture off: numbers, ids, labels. No student text here. */
  metadata?: Record<string, unknown>;
  usage?: Usage;
  /** The model that actually answered (it can differ after a fallback). */
  model?: string;
  error?: unknown;
  level?: "DEBUG" | "DEFAULT" | "WARNING" | "ERROR";
  statusMessage?: string;
};

export type StartOptions = {
  type?: ObservationType;
  /** Shown only when LANGFUSE_CAPTURE_CONTENT is on. */
  input?: unknown;
  metadata?: Record<string, unknown>;
  model?: string;
  modelParameters?: Record<string, unknown>;
  /** Start time if the work already happened. */
  startMs?: number;
};

/** One span or generation. All methods are safe no-ops when tracing is off. */
export class Observation {
  private ended = false;
  private readonly attrs: Record<string, AttrValue> = {};
  private model?: string;
  private readonly startMs: number;

  constructor(
    private readonly tracer: Tracer,
    readonly spanId: string,
    private readonly parentSpanId: string | undefined,
    private readonly name: string,
    opts: StartOptions,
  ) {
    this.startMs = opts.startMs ?? Date.now();
    if (!tracer.enabled) return;
    try {
      this.attrs["langfuse.observation.type"] = opts.type ?? "span";
      if (opts.model) {
        this.model = opts.model;
        this.attrs["langfuse.observation.model.name"] = opts.model;
      }
      if (opts.modelParameters) this.attrs["langfuse.observation.model.parameters"] = json(opts.modelParameters);
      if (opts.input !== undefined && tracer.captureContent) this.attrs["langfuse.observation.input"] = json(opts.input);
      this.setMetadata(opts.metadata);
    } catch {
      /* never throw */
    }
  }

  /** A child span or generation under this one. */
  child(name: string, opts: StartOptions = {}): Observation {
    return this.tracer.start(name, opts, this.spanId);
  }

  /** Runs `fn` inside a child observation, ending it with the error if `fn` throws (then rethrows). */
  async wrap<T>(name: string, opts: StartOptions, fn: (o: Observation) => Promise<T>, done?: (r: T) => EndOptions): Promise<T> {
    const o = this.child(name, opts);
    try {
      const r = await fn(o);
      o.end(done ? safe(() => done(r), {}) : {});
      return r;
    } catch (err) {
      o.end({ error: err });
      throw err;
    }
  }

  setMetadata(metadata?: Record<string, unknown>) {
    if (!this.tracer.enabled || !metadata) return;
    try {
      for (const [k, v] of Object.entries(metadata)) {
        if (v === undefined || v === null) continue;
        this.attrs[`langfuse.observation.metadata.${k}`] =
          typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : json(v);
      }
    } catch {
      /* never throw */
    }
  }

  end(opts: EndOptions = {}) {
    if (this.ended) return;
    this.ended = true;
    if (!this.tracer.enabled) return;
    try {
      const endMs = Date.now();
      if (opts.model && opts.model !== this.model) {
        this.attrs["langfuse.observation.model.name"] = opts.model;
        this.model = opts.model;
      }
      if (opts.output !== undefined && this.tracer.captureContent) this.attrs["langfuse.observation.output"] = json(opts.output);
      this.setMetadata(opts.metadata);
      if (opts.usage) {
        const usage: Record<string, number> = { input: opts.usage.input, output: opts.usage.output };
        for (const k of ["cache_read_input_tokens", "cache_creation_input_tokens", "reasoning_tokens", "web_search_requests"] as const) {
          if (opts.usage[k]) usage[k] = opts.usage[k]!;
        }
        usage.total = opts.usage.input + opts.usage.output + (opts.usage.cache_read_input_tokens ?? 0) + (opts.usage.cache_creation_input_tokens ?? 0);
        this.attrs["langfuse.observation.usage_details"] = JSON.stringify(usage);
        const cost = this.model ? costOf(this.model, opts.usage) : undefined;
        if (cost) this.attrs["langfuse.observation.cost_details"] = JSON.stringify(cost);
      }
      let errorText: string | undefined;
      if (opts.error !== undefined) {
        errorText = opts.error instanceof Error ? `${opts.error.name}: ${opts.error.message}` : String(opts.error);
        errorText = errorText.slice(0, 1000);
      }
      const level = opts.level ?? (errorText ? "ERROR" : undefined);
      if (level) this.attrs["langfuse.observation.level"] = level;
      const status = opts.statusMessage ?? errorText;
      if (status) this.attrs["langfuse.observation.status_message"] = status.slice(0, 1000);
      this.tracer.record({
        traceId: this.tracer.traceId,
        spanId: this.spanId,
        parentSpanId: this.parentSpanId,
        name: this.name,
        startMs: this.startMs,
        endMs,
        attributes: this.attrs,
        error: level === "ERROR" ? (status ?? "error") : undefined,
      });
    } catch {
      /* never throw */
    }
  }
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export type TraceOptions = {
  /** Same seed = same trace, so separate actions (the judge) can add to one trace. */
  traceSeed: string;
  name: string;
  userId?: string;
  sessionId?: string;
  tags?: string[];
  /** Ids and labels on every span (filterable in Langfuse). No student text. */
  metadata?: Record<string, string | number | boolean | undefined | null>;
  release?: string;
};

/**
 * Collects the spans of one action and sends them with `flush()`.
 * Create with `startTracer`; it is a no-op when Langfuse keys aren't set.
 */
export class Tracer {
  readonly enabled: boolean;
  readonly captureContent: boolean;
  readonly traceId: string;
  /** Span id of the trace's root span (the same in every action that shares the seed). */
  readonly rootSpanId: string;
  private readonly config: Config | null;
  private readonly spans: RecordedSpan[] = [];
  private readonly traceAttrs: Record<string, AttrValue> = {};

  constructor(private readonly opts: TraceOptions) {
    this.config = safe(readConfig, null);
    this.enabled = this.config !== null;
    this.captureContent = this.config?.captureContent ?? false;
    this.traceId = hashId(`trace:${opts.traceSeed}`, 32);
    this.rootSpanId = hashId(`root:${opts.traceSeed}`, 16);
    if (!this.enabled) return;
    try {
      this.traceAttrs["langfuse.trace.name"] = opts.name;
      if (opts.userId) this.traceAttrs["langfuse.user.id"] = opts.userId;
      if (opts.sessionId) this.traceAttrs["langfuse.session.id"] = opts.sessionId;
      if (this.config!.environment) this.traceAttrs["langfuse.environment"] = this.config!.environment;
      if (opts.release) this.traceAttrs["langfuse.release"] = opts.release;
      this.setTags(opts.tags ?? []);
      this.setTraceMetadata(opts.metadata ?? {});
    } catch {
      /* never throw */
    }
  }

  /** Adds tags to every span this tracer sends (tags must be on each span to filter). */
  addTags(...tags: (string | undefined | null | false)[]) {
    if (!this.enabled) return;
    const current = (this.traceAttrs["langfuse.trace.tags"] as string[] | undefined) ?? [];
    this.setTags([...current, ...tags.filter((t): t is string => typeof t === "string" && t.length > 0)]);
  }

  private setTags(tags: string[]) {
    this.traceAttrs["langfuse.trace.tags"] = [...new Set(tags)];
  }

  setTraceMetadata(metadata: Record<string, string | number | boolean | undefined | null>) {
    if (!this.enabled) return;
    for (const [k, v] of Object.entries(metadata)) {
      if (v !== undefined && v !== null) this.traceAttrs[`langfuse.trace.metadata.${k}`] = v;
    }
  }

  /** The root span of the trace. Only the action that owns the trace should end it. */
  root(opts: StartOptions = {}): Observation {
    return new Observation(this, this.rootSpanId, undefined, this.opts.name, opts);
  }

  start(name: string, opts: StartOptions = {}, parentSpanId: string = this.rootSpanId): Observation {
    return new Observation(this, hexId(8), parentSpanId, name, opts);
  }

  /** @internal */
  record(span: RecordedSpan) {
    if (this.enabled) this.spans.push(span);
  }

  /**
   * Sends every recorded span in one request. Never throws, never waits longer
   * than FLUSH_TIMEOUT_MS. Await it before the action returns.
   */
  async flush(): Promise<void> {
    if (!this.enabled || this.spans.length === 0 || !this.config) return;
    const batch = this.spans.splice(0, this.spans.length);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FLUSH_TIMEOUT_MS);
    try {
      const body = JSON.stringify({
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: "service.name", value: { stringValue: "study-buddy-evaluation" } },
                ...(this.config.environment
                  ? [{ key: "deployment.environment.name", value: { stringValue: this.config.environment } }]
                  : []),
              ],
            },
            scopeSpans: [
              {
                scope: { name: "study-buddy-convex", version: "1" },
                spans: batch.map((s) => ({
                  traceId: s.traceId,
                  spanId: s.spanId,
                  ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}),
                  name: s.name,
                  kind: 1,
                  startTimeUnixNano: nanos(s.startMs),
                  endTimeUnixNano: nanos(Math.max(s.endMs, s.startMs)),
                  attributes: Object.entries({ ...this.traceAttrs, ...s.attributes }).map(([key, v]) => ({ key, value: otlpValue(v) })),
                  status: s.error ? { code: 2, message: s.error } : { code: 1 },
                })),
              },
            ],
          },
        ],
      });
      const res = await fetch(this.config.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: this.config.auth,
          "x-langfuse-public-key": this.config.publicKey,
          "x-langfuse-ingestion-version": "4",
          "x-langfuse-sdk-name": "study-buddy-convex",
        },
        body,
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.warn(`Langfuse rejected ${batch.length} spans: HTTP ${res.status} ${text.slice(0, 300)}`);
      }
    } catch (err) {
      console.warn("Langfuse flush failed (the evaluation is unaffected)", err instanceof Error ? err.message : err);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function startTracer(opts: TraceOptions): Tracer {
  return new Tracer(opts);
}

/** Trace seed for one evaluation run: the same for the runner and its judge. */
export function evaluationTraceSeed(e: { _id: string; createdAt: number; queuedAt?: number }): string {
  return `evaluation:${e._id}:${e.queuedAt ?? e.createdAt}`;
}
