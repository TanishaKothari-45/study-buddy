"use client";

import { ReactNode, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
    AlertTriangle,
    BookOpenCheck,
    CheckCircle2,
    CircleAlert,
    CircleX,
    ImageIcon,
    PenLine,
    ListChecks,
    ChevronDown,
    Compass,
    Lightbulb,
    MessageSquareQuote,
    Newspaper,
    Sparkles,
    Target,
    ThumbsUp,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { blueprintLines, idealFor } from "@/lib/blueprintLines";
import { ExaminerMark, Highlight } from "@/components/evaluate/motion";
import { MarginNote, PhotoStrip, usePhotoBox } from "@/components/evaluate/PhotoStrip";
import { quoteFromWhere } from "@convex/evaluation/lineBoxes";
import { CheckedCopy } from "@/components/evaluate/CheckedCopy";
import { usePhotoPages } from "@/components/evaluate/PhotoStrip";

/* The result shape comes from the evaluator (see convex/evaluation/prompts.ts).
   The model can leave fields out, so everything here is read defensively. */
type AnyRecord = Record<string, any>;

const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const asText = (v: unknown): string => (typeof v === "string" ? v : "");

// Same cleanup the old result card did for blueprint text.
function formatBlueprintText(text: string): string {
    if (!text) return text;
    return text
        .replace(/(\d+)\.\s*\n\s*\*\*/g, "$1. **")
        .replace(/\*\*([^*:]+?):\s*\n\s*\*\*/g, "**$1:**")
        .replace(/\*\*\s*\n\s*\*\*/g, "**")
        .replace(/\*\*/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

// Shows each blueprint line with its label ("Start with:", "Part 1 – …:",
// a dimension name) in bold. "Dimension (X):" is shortened to "X".
function BlueprintLines({ text }: { text: string }) {
    const lines = blueprintLines(text);
    return (
        <div className="space-y-1.5 text-sm leading-relaxed text-ev-muted">
            {lines.map((l, i) =>
                l.kind === "part" ? (
                    <p key={i} className={cn("font-semibold italic text-ev-text", i > 0 && "pt-4")}>
                        {l.label}
                    </p>
                ) : l.kind === "label" ? (
                    <p key={i}>
                        <span className="font-semibold text-ev-text">{l.label}:</span>
                        {l.text ? <> {l.text}</> : null}
                    </p>
                ) : (
                    <p key={i}>{l.text}</p>
                ),
            )}
        </div>
    );
}

const item = {
    hidden: { opacity: 0, y: 14 },
    show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: "easeOut" as const } },
};

/* ── Building blocks ──────────────────────────────────────────── */

const chipPop = {
    hidden: { opacity: 0, scale: 0.6 },
    show: { opacity: 1, scale: 1, transition: { type: "spring" as const, stiffness: 420, damping: 18 } },
};

function Chip({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" }) {
    return (
        <motion.span
            variants={chipPop}
            className={cn(
                "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium",
                tone === "accent"
                    ? "bg-ev-accent/10 text-ev-accent ring-1 ring-ev-accent/20"
                    : "bg-ev-subtle text-ev-muted ring-1 ring-ev-border",
            )}
        >
            {children}
        </motion.span>
    );
}

function Stat({ value, label, tone }: { value: number; label: string; tone: "success" | "danger" | "warning" }) {
    const toneClass = {
        success: "text-ev-success bg-ev-success/10",
        danger: "text-ev-danger bg-ev-danger/10",
        warning: "text-ev-warning bg-ev-warning/10",
    }[tone];
    return (
        <div className={cn("rounded-xl px-3 py-2.5 sm:px-4 sm:py-3", toneClass)}>
            <p className="text-2xl font-semibold tabular-nums">{value}</p>
            <p className="text-[11px] font-medium leading-tight opacity-80 sm:text-xs">{label}</p>
        </div>
    );
}

/* Each section keeps one colour so students learn where things are:
   red = gaps and fact errors, amber = directive, purple = current affairs,
   green = the ideal answer, blue = maps and presentation. */
type Tone = "accent" | "danger" | "warning" | "success" | "info" | "plum";
const TONE_ICON: Record<Tone, string> = {
    accent: "bg-ev-accent/10 text-ev-accent",
    danger: "bg-ev-danger/10 text-ev-danger",
    warning: "bg-ev-warning/10 text-ev-warning",
    success: "bg-ev-success/10 text-ev-success",
    info: "bg-ev-info/10 text-ev-info",
    plum: "bg-ev-plum/10 text-ev-plum",
};

function Section({
    icon: Icon,
    title,
    subtitle,
    count,
    tone = "accent",
    defaultOpen = true,
    children,
}: {
    icon: typeof Target;
    title: string;
    subtitle?: string;
    count?: number;
    tone?: Tone;
    defaultOpen?: boolean;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        <motion.section
            variants={item}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.15 }}
            className="overflow-hidden rounded-2xl border border-ev-border bg-ev-surface shadow-sm"
        >
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                className="flex min-h-[56px] w-full items-center gap-3 px-4 py-3.5 text-left sm:px-5 sm:py-4 transition-colors hover:bg-ev-subtle/60"
            >
                <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", TONE_ICON[tone])}>
                    <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-semibold text-ev-text">
                        {title}
                        {typeof count === "number" && count > 0 && (
                            <span className="rounded-full bg-ev-subtle px-2 py-0.5 text-xs font-medium text-ev-muted">{count}</span>
                        )}
                    </span>
                    {subtitle && <span className="block text-xs text-ev-muted">{subtitle}</span>}
                </span>
                <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.2 }}>
                    <ChevronDown className="h-4 w-4 text-ev-muted" />
                </motion.span>
            </button>
            <AnimatePresence initial={false}>
                {open && (
                    <motion.div
                        key="content"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.25, ease: "easeInOut" }}
                    >
                        <div className="border-t border-ev-border px-4 py-4 text-sm sm:px-5 sm:py-5 leading-relaxed text-ev-text">{children}</div>
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.section>
    );
}

/** A card whose body folds away under its heading. Open by default; nothing inside is changed. */
function Fold({
    label,
    className,
    labelClassName = "text-ev-muted",
    children,
    footer,
}: {
    label: ReactNode;
    className?: string;
    labelClassName?: string;
    children: ReactNode;
    footer?: ReactNode;
}) {
    const [open, setOpen] = useState(true);
    return (
        <div className={cn("overflow-hidden rounded-2xl border shadow-sm", className ?? "border-ev-border bg-ev-surface")}>
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                className="flex min-h-[48px] w-full items-center gap-2 px-4 py-3 text-left sm:px-6"
            >
                <span className={cn("flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold", labelClassName)}>{label}</span>
                <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.2 }}>
                    <ChevronDown className="h-4 w-4 text-ev-muted" />
                </motion.span>
            </button>
            <AnimatePresence initial={false}>
                {open && (
                    <motion.div
                        key="content"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.25, ease: "easeInOut" }}
                        className="overflow-hidden"
                    >
                        <div className="px-4 pb-4 sm:px-6 sm:pb-6">{children}</div>
                    </motion.div>
                )}
            </AnimatePresence>
            {footer && <div className="px-4 pb-4 sm:px-6 sm:pb-6">{footer}</div>}
        </div>
    );
}

function BulletList({ items, marker = "accent" }: { items: string[]; marker?: "accent" | "success" | "danger" }) {
    const dot = { accent: "bg-ev-accent", success: "bg-ev-success", danger: "bg-ev-danger" }[marker];
    return (
        <div role="list" className="space-y-2 text-sm">
            {items.map((t, i) => (
                <div role="listitem" key={i} className="flex gap-2.5">
                    <span className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", dot)} />
                    <span className="text-ev-text/90">{t}</span>
                </div>
            ))}
        </div>
    );
}

const SEVERITY_STYLE: Record<string, { label: string; bar: string; badge: string }> = {
    high: { label: "High", bar: "bg-ev-danger", badge: "bg-ev-danger/10 text-ev-danger" },
    medium: { label: "Medium", bar: "bg-ev-warning", badge: "bg-ev-warning/10 text-ev-warning" },
    low: { label: "Low", bar: "bg-ev-info", badge: "bg-ev-info/10 text-ev-info" },
};


/* ── "Your answer vs the ideal": the merged review ─────────────── */

const STATUS_STYLE: Record<string, { icon: typeof Target; color: string; label: string }> = {
    covered: { icon: CheckCircle2, color: "text-ev-success", label: "Covered" },
    weak: { icon: CircleAlert, color: "text-ev-warning", label: "Weak" },
    missing: { icon: CircleX, color: "text-ev-danger", label: "Missing" },
};

export function SeverityTag({ severity }: { severity?: string }) {
    if (!severity) return null;
    if (severity === "critical") {
        return <span className="rounded-full bg-ev-danger px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">Critical</span>;
    }
    const style = SEVERITY_STYLE[severity];
    if (!style) return null;
    return <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", style.badge)}>{style.label}</span>;
}

/** The small labels on a note, as one quiet line of text instead of a row of pills. Same in both views.
    Severity leads in its colour; "Top fix", the status and evidence follow in grey. */
export function NoteTags({ severity, top, status, verdict, evidence }: { severity?: string; top?: boolean; status?: string; verdict?: string; evidence?: string }) {
    const sev = severity === "critical" ? { label: "Critical", cls: "text-ev-danger" } : severity && SEVERITY_STYLE[severity] ? { label: SEVERITY_STYLE[severity].label, cls: SEVERITY_TEXT[severity] } : null;
    // Status, verdict and evidence get their own colour too, so they don't get lost in grey.
    const rest: { text: string; cls: string }[] = [];
    if (status && status !== "covered") rest.push({ text: status, cls: TAG_TEXT[status] ?? "text-ev-muted" });
    if (verdict && verdict !== status) rest.push({ text: verdict, cls: TAG_TEXT[verdict] ?? "text-ev-muted" });
    if (evidence && evidence !== "not needed") rest.push({ text: `evidence ${evidence}`, cls: TAG_TEXT[`evidence ${evidence}`] ?? "text-ev-warning" });
    if (!sev && !top && rest.length === 0) return null;
    return (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-ev-muted">
            {sev && (
                <span className={cn("inline-flex items-center gap-1 font-semibold", sev.cls)}>
                    <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
                    {sev.label}
                </span>
            )}
            {top && <span className="font-semibold text-ev-accent">★ Top fix</span>}
            {rest.map((r) => (
                <span key={r.text} className={cn("font-semibold first-letter:uppercase", r.cls)}>{r.text}</span>
            ))}
        </p>
    );
}

const SEVERITY_TEXT: Record<string, string> = { high: "text-ev-danger", medium: "text-ev-warning", low: "text-ev-muted" };
const TAG_TEXT: Record<string, string> = {
    missing: "text-ev-danger",
    weak: "text-ev-warning",
    "wrong fact": "text-ev-danger",
    "off-topic": "text-ev-text",
    "evidence missing": "text-ev-danger",
    "evidence incomplete": "text-ev-warning",
};

export const VERDICT_STYLE: Record<string, string> = {
    weak: "bg-ev-warning/10 text-ev-warning",
    "off-topic": "bg-ev-subtle text-ev-muted",
    "wrong fact": "bg-ev-danger/10 text-ev-danger",
};

// Highlighter colour for a quoted line, by what is wrong with it.
const HL_COLOR: Record<string, string> = {
    weak: "hsl(var(--warning) / 0.22)",
    "wrong fact": "hsl(var(--danger) / 0.2)",
    "off-topic": "hsl(var(--text-muted) / 0.18)",
};

function YourLine({ line }: { line: AnyRecord }) {
    const evidence = asText(line.evidence);
    const photo = usePhotoBox(line.you_wrote);
    const note = asText(line.margin_note);
    return (
        <div className="space-y-1 rounded-lg bg-ev-subtle p-3 text-sm">
            <NoteTags verdict={asText(line.verdict)} evidence={evidence} />
            {photo ? (
                <div className="space-y-1.5 pt-1">
                    <PhotoStrip url={photo.url} box={photo.box} alt={`You wrote: ${asText(line.you_wrote)}`} />
                    {note && <MarginNote className="block">{note}</MarginNote>}
                </div>
            ) : (
                asText(line.you_wrote) && (
                    <p className="text-ev-muted">
                        <span className="font-medium">You wrote: </span>
                        <span className="italic text-ev-text/90">
                            “<Highlight color={HL_COLOR[asText(line.verdict)] ?? "hsl(var(--warning) / 0.22)"}>{line.you_wrote}</Highlight>”
                        </span>
                    </p>
                )
            )}
            {asText(line.comment) && <p className="text-ev-text/90">{line.comment}</p>}
            {asText(line.fix) && (
                <p className="text-ev-text/90">
                    <span className="font-semibold text-ev-success">Fix: </span>
                    {line.fix}
                </p>
            )}
            <FixOptions options={line.options} />
        </div>
    );
}

/** Extra ways to strengthen a point, from the research or lasting references. The student picks one or two. */
export function FixOptions({ options }: { options: unknown }) {
    const list = asArray<AnyRecord>(options).filter((o) => asText(o.add));
    if (list.length === 0) return null;
    return (
        <div className="mt-1 rounded-md bg-ev-success/5 px-3 py-2">
            <p className="text-xs font-semibold text-ev-success">Or use one of these</p>
            <div role="list" className="mt-1 space-y-1">
                {list.map((o, i) => (
                    <div role="listitem" key={i} className="flex gap-2 text-ev-text/90">
                        <span aria-hidden className="text-ev-success">•</span>
                        <span>
                            {o.add}
                            {asText(o.where) && <span className="text-ev-muted"> · {o.where}</span>}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
}

function FactQuote({ f }: { f: AnyRecord }) {
    const photo = usePhotoBox(f.you_wrote);
    const note = asText(f.margin_note);
    if (photo) {
        return (
            <div className="space-y-1.5">
                <PhotoStrip url={photo.url} box={photo.box} alt={`You wrote: ${asText(f.you_wrote)}`} />
                {note && <MarginNote className="block">{note}</MarginNote>}
            </div>
        );
    }
    if (!asText(f.you_wrote)) return null;
    return (
        <p className="text-ev-muted">
            <span className="font-medium">You wrote: </span>
            <span className="italic">“{f.you_wrote}”</span>
        </p>
    );
}

function PresentationQuote({ p }: { p: AnyRecord }) {
    const photo = usePhotoBox(p.you_wrote);
    if (photo) {
        return (
            <div className="space-y-1.5">
                <SeverityTag severity={asText(p.severity)} />
                <PhotoStrip url={photo.url} box={photo.box} alt={`You wrote: ${asText(p.you_wrote)}`} />
            </div>
        );
    }
    return (
        <div className="flex flex-wrap items-center gap-2">
            <SeverityTag severity={asText(p.severity)} />
            {asText(p.you_wrote) && <span className="italic text-ev-muted">“{p.you_wrote}”</span>}
        </div>
    );
}

/** Current affairs: the place on the student's page where a development should go. */
function AddHereStrip({ where }: { where: unknown }) {
    const photo = usePhotoBox(quoteFromWhere(where));
    if (!photo) return null;
    return (
        <div className="mb-2 space-y-1">
            <PhotoStrip url={photo.url} box={photo.box} alt={`Add it near: ${quoteFromWhere(where)}`} />
            <MarginNote className="block">Add this here ↓</MarginNote>
        </div>
    );
}

/** "Start with: Definition of …": the ideal-structure line an item checks, then its element. Same in both views. */
export function ItemTitle({ it, className }: { it: AnyRecord; className?: string }) {
    const label = asText(it.ideal_line).trim();
    const el = asText(it.element);
    const same = label && el.toLowerCase().startsWith(label.toLowerCase());
    return (
        <span className={className}>
            {label && !same && <span className="text-ev-text">{label}: </span>}
            {el}
        </span>
    );
}

/** The ideal-structure text for an item, matched by its ideal_line label ("Start with", a dimension, "Way ahead"). */
export function idealTextFor(it: AnyRecord, rows: { label: string; text: string }[]): string {
    const label = asText(it.ideal_line).trim().toLowerCase();
    if (!label) return "";
    const hit = rows.find((r) => r.label.toLowerCase() === label) ?? rows.find((r) => r.label && (r.label.toLowerCase().includes(label) || label.includes(r.label.toLowerCase())));
    return hit?.text ?? "";
}

/** One row's explanation, the same in both views: the ideal, what was done well or what is missing, and why it matters here. */
export function RowInfo({ it, ideal, showComment = true }: { it: AnyRecord; ideal?: string; showComment?: boolean }) {
    const covered = it.status === "covered";
    return (
        <>
            {covered && asText(it.done_well) && <p className="text-sm text-ev-text/90">{it.done_well}</p>}
            {ideal && (
                <p className="text-[13px] text-ev-muted">
                    <span className="font-semibold text-ev-text/80">Ideal: </span>
                    {ideal}
                </p>
            )}
            {/* One sentence: what is missing, with why it matters built in. */}
            {!covered && showComment && asText(it.comment) && <p className="text-sm text-ev-text/90">{it.comment}</p>}
        </>
    );
}

function ReviewItem({ it, isTop, ideal }: { it: AnyRecord; isTop: boolean; ideal?: string }) {
    const st = STATUS_STYLE[String(it.status)] ?? STATUS_STYLE.weak;
    const Icon = st.icon;
    const covered = it.status === "covered";
    const lines = asArray<AnyRecord>(it.your_lines);
    return (
        <div className={cn("flex gap-3", covered ? "py-2" : "py-3")}>
            <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", st.color)} aria-label={st.label} />
            <div className="min-w-0 flex-1 space-y-1.5">
                <p className={cn("font-semibold", covered ? "text-ev-muted" : "text-ev-text")}>{asText(it.element) || asText(it.ideal_line) ? <ItemTitle it={it} /> : st.label}</p>
                {!covered && <NoteTags severity={asText(it.severity)} top={isTop} status={asText(it.status)} />}
                <RowInfo it={it} ideal={ideal} />
                {/* With the student's lines listed, the fixes live on those lines. */}
                {!covered && lines.length === 0 && asText(it.fix) && (
                    <p className="text-sm text-ev-text/90">
                        <span className="font-semibold text-ev-success">Fix: </span>
                        {it.fix}
                    </p>
                )}
                {!covered && lines.length === 0 && (
                    <div className="text-sm">
                        <FixOptions options={it.options} />
                    </div>
                )}
                {lines.length > 0 && (
                    <div className="space-y-2 pt-1">
                        {lines.map((l, i) => (
                            <YourLine key={i} line={l} />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

export function GroupSummary({ text, lead }: { text: string; lead?: string }) {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    return (
        <div className="mt-1 space-y-1 text-sm text-ev-muted">
            {lines.map((l, i) => {
                const m = l.match(/^(Evidence)\s*:\s*(.*)$/i);
                return m ? (
                    <p key={i}>
                        <span className="font-semibold text-ev-text">Evidence:</span> {m[2]}
                    </p>
                ) : (
                    <p key={i}>
                        {lead && i === 0 && <span className="font-semibold text-ev-text">{lead} </span>}
                        {l}
                    </p>
                );
            })}
        </div>
    );
}

/** The ideal structure's lines for one part (Start with / Why it matters, the dimensions, Sum up / Way ahead). Same in both views. */
export function IdealLines({ group, structure }: { group: string; structure: AnyRecord }) {
    const ideal = idealFor(group, structure);
    if (ideal.length === 0) return null;
    return (
        <div className="mt-1.5 space-y-1 rounded-md bg-ev-success/5 px-2.5 py-2 text-sm">
            <p className="text-xs font-semibold text-ev-success">The ideal</p>
            {ideal.map((l, i) => (
                <p key={i} className="text-ev-text/90">
                    {l.label && <span className="font-semibold text-ev-text">{l.label}: </span>}
                    {l.text}
                </p>
            ))}
        </div>
    );
}

/** Whether this part's items carry ideal-line labels (runs from ea26e9d on). */
export function hasLabels(g: AnyRecord): boolean {
    return asArray<AnyRecord>(g.items).some((it) => asText(it.ideal_line));
}

function AnswerVsIdeal({ groups, top, structure }: { groups: AnyRecord[]; top: Set<AnyRecord>; structure: AnyRecord }) {
    return (
        <div className="space-y-6">
            {groups.map((g, gi) => (
                <div key={gi}>
                    <h4 className="text-[15px] font-semibold text-ev-text">{asText(g.group) || `Part ${gi + 1}`}</h4>
                    {asText(g.summary) && <GroupSummary text={g.summary} lead="In short:" />}
                    {/* Labelled runs fold each ideal line into its row; older runs keep the ideal as one box. */}
                    {!hasLabels(g) && <IdealLines group={asText(g.group)} structure={structure} />}
                    <div className="mt-1 divide-y divide-ev-border">
                        {asArray<AnyRecord>(g.items).map((it, i) => (
                            <ReviewItem key={i} it={it} isTop={top.has(it)} ideal={idealTextFor(it, idealFor(asText(g.group), structure))} />
                        ))}
                    </div>
                </div>
            ))}
        </div>
    );
}

const DREW_STYLE: Record<string, string> = {
    good: "bg-ev-success/10 text-ev-success",
    "partly useful": "bg-ev-warning/10 text-ev-warning",
    "not relevant": "bg-ev-danger/10 text-ev-danger",
};

export function YouDrew({ d }: { d: AnyRecord }) {
    const verdict = asText(d.verdict);
    return (
        <div className="space-y-1.5 rounded-lg border border-ev-border p-3">
            <p className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ev-text">You drew</span>
                {verdict && verdict !== "none" && (
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize", DREW_STYLE[verdict] ?? "bg-ev-subtle text-ev-muted")}>
                        {verdict}
                    </span>
                )}
            </p>
            {asText(d.what) && <p>{d.what}</p>}
            {asText(d.worked) && (
                <p>
                    <span className="font-semibold text-ev-success">✓ Worked: </span>
                    {d.worked}
                </p>
            )}
            {asText(d.improve) && (
                <p>
                    <span className="font-semibold text-ev-accent">↑ Draw it better: </span>
                    {d.improve}
                </p>
            )}
        </div>
    );
}

function VisualFeedback({ value }: { value: unknown }) {
    if (typeof value === "string") return <p className="whitespace-pre-line text-ev-text/90">{value}</p>;
    const v = (value ?? {}) as AnyRecord;
    const adds = asArray<AnyRecord>(v.could_add);
    return (
        <div className="space-y-2 text-sm text-ev-text/90">
            {asText(v.needed) && (
                <p>
                    <span className="font-semibold text-ev-text">Needed:</span> <span className="capitalize">{v.needed}</span>
                </p>
            )}
            {asText(v.you_drew) && (
                <p>
                    <span className="font-semibold text-ev-text">You drew:</span> {v.you_drew}
                </p>
            )}
            {v.you_drew && typeof v.you_drew === "object" && <YouDrew d={v.you_drew as AnyRecord} />}
            {adds.map((a, i) => (
                <div key={i} className="rounded-lg bg-ev-subtle p-3">
                    <p>
                        <span className="font-semibold text-ev-text">Could add{asText(a.visual) ? ` (${asText(a.visual)})` : ""}:</span> {asText(a.what)}
                    </p>
                    {asText(a.where) && (
                        <p className="mt-1 text-ev-muted">
                            <span className="font-semibold">Where:</span> {a.where}
                        </p>
                    )}
                    {asText(a.why_it_helps) && (
                        <p className="mt-1 text-ev-muted">
                            <span className="font-semibold">Why it helps:</span> {a.why_it_helps}
                        </p>
                    )}
                </div>
            ))}
        </div>
    );
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/** The few points that matter most: critical first, then high. Marked "Top fix" in the review. */
const CHECK_STYLE: Record<string, { mark: string; label: string; cls: string }> = {
    correct: { mark: "✓", label: "Correct", cls: "bg-ev-success/10 text-ev-success" },
    outdated: { mark: "!", label: "Outdated", cls: "bg-ev-warning/10 text-ev-warning" },
    wrong: { mark: "✗", label: "Wrong", cls: "bg-ev-danger/10 text-ev-danger" },
};

function LevelChip({ level }: { level: string }) {
    const must = level.toLowerCase().startsWith("must");
    return (
        <span
            className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide",
                must ? "bg-ev-danger/10 text-ev-danger" : "bg-ev-accent/10 text-ev-accent",
            )}
        >
            {must ? "Must have" : "Good to have"}
        </span>
    );
}

/** Current affairs: relevance, facts used (checked), what to add with where and how to link, and optional extras. */
/** In Page view the "Add this" items are already on the pages, so this section keeps the rest (what you used, extras) and points there. */
function CurrentAffairs({ ca, addOnPages = false }: { ca: AnyRecord; addOnPages?: boolean }) {
    const [showMore, setShowMore] = useState(true);
    const relevance = asText(ca.relevance) || asText(ca.relevance_expected);
    const used = asArray<AnyRecord | string>(ca.you_used);
    const add = asArray<AnyRecord>(ca.add);
    const more = asArray<AnyRecord>(ca.more);
    const isNew = Array.isArray(ca.you_used) || Array.isArray(ca.add);
    const relTone =
        relevance === "must have" || relevance === "yes"
            ? "bg-ev-danger/10 text-ev-danger"
            : relevance === "good to have" || relevance === "partial"
              ? "bg-ev-warning/10 text-ev-warning"
              : "bg-ev-subtle text-ev-muted";

    return (
        <div className="space-y-5">
            {relevance && (
                <p className="flex items-center gap-2">
                    <span className="text-ev-muted">Relevance for this question:</span>
                    <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize", relTone)}>{relevance}</span>
                </p>
            )}

            {isNew ? (
                <>
                    {used.length > 0 && (
                        <div>
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ev-muted">You used</p>
                            <ul className="space-y-2">
                                {used.map((u, i) => {
                                    const item = typeof u === "string" ? { you_wrote: u } : u;
                                    const st = CHECK_STYLE[asText(item.check)];
                                    return (
                                        <li key={i} className="flex items-start gap-2">
                                            <span
                                                className={cn(
                                                    "mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                                                    st ? st.cls : "bg-ev-subtle text-ev-muted",
                                                )}
                                            >
                                                {st ? `${st.mark} ${st.label}` : "Not checked"}
                                            </span>
                                            <span>
                                                <span className="italic text-ev-text">“{asText(item.you_wrote)}”</span>
                                                {asText(item.note) && <span className="block text-ev-muted">{item.note}</span>}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    )}

                    {add.length > 0 && !addOnPages && (
                        <div>
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ev-accent">Add to your answer</p>
                            <ul className="space-y-3">
                                {add.map((a, i) => (
                                    <li key={i} className="rounded-lg border border-ev-border p-3">
                                        <AddHereStrip where={a.where} />
                                        <div className="flex flex-wrap items-start gap-2">
                                            <LevelChip level={asText(a.level)} />
                                            <p className="font-medium text-ev-text">
                                                {asText(a.development)}
                                                {asText(a.date) && <span className="font-normal text-ev-muted"> · {a.date}</span>}
                                            </p>
                                        </div>
                                        <dl className="mt-2 space-y-1 text-sm">
                                            {asText(a.where) && (
                                                <div>
                                                    <dt className="inline font-semibold text-ev-muted">Where: </dt>
                                                    <dd className="inline text-ev-text/90">{a.where}</dd>
                                                </div>
                                            )}
                                            {asText(a.how_to_link) && (
                                                <div className="rounded-md bg-ev-accent/10 px-2 py-1.5">
                                                    <dt className="inline font-semibold text-ev-accent">How to link: </dt>
                                                    <dd className="inline text-ev-text">{a.how_to_link}</dd>
                                                </div>
                                            )}
                                            {asText(a.why) && (
                                                <div>
                                                    <dt className="inline font-semibold text-ev-muted">Adds: </dt>
                                                    <dd className="inline text-ev-text/90">{a.why}</dd>
                                                </div>
                                            )}
                                        </dl>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {more.length > 0 && (
                        <div>
                            <button
                                type="button"
                                onClick={() => setShowMore((v) => !v)}
                                className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-ev-muted hover:text-ev-text"
                            >
                                <ChevronDown className={cn("h-4 w-4 transition-transform", showMore ? "" : "-rotate-90")} />
                                More recent developments ({more.length})
                            </button>
                            {showMore && (
                                <ul className="mt-2 space-y-2 pl-5">
                                    {more.map((m, i) => (
                                        <li key={i} className="list-disc text-ev-text/90">
                                            {asText(m.development)}
                                            {asText(m.date) && <span className="text-ev-muted"> · {m.date}</span>}
                                            {asText(m.where) && <span className="block text-sm text-ev-muted">Where: {m.where}</span>}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}

                    {used.length === 0 && add.length === 0 && more.length === 0 && (
                        <p className="text-ev-muted">Nothing to add on current affairs for this question.</p>
                    )}
                </>
            ) : (
                /* Older evaluations */
                <>
                    {asArray<string>(ca.used_contemporary_references).length > 0 && (
                        <div>
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ev-muted">You used</p>
                            <BulletList items={asArray<string>(ca.used_contemporary_references)} marker="success" />
                        </div>
                    )}
                    {asArray<string>(ca.critical_misses).length > 0 && (
                        <div>
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ev-danger">Missed</p>
                            <BulletList items={asArray<string>(ca.critical_misses)} marker="danger" />
                        </div>
                    )}
                    {asText(ca.examiner_impact) && (
                        <p className="border-l-2 border-ev-border pl-3 italic text-ev-muted">{ca.examiner_impact}</p>
                    )}
                    {asArray<string>(ca.how_to_fix).length > 0 && (
                        <div className="rounded-lg bg-ev-accent/10 p-3">
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ev-accent">How to link current affairs</p>
                            <BulletList items={asArray<string>(ca.how_to_fix)} />
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

/** Label for each block of the verdict card. */
function VerdictLabel({ icon: Icon, tone, children }: { icon: typeof ThumbsUp; tone: string; children: ReactNode }) {
    return (
        <p className={cn("mb-2 flex items-center gap-2 text-sm font-bold", tone)}>
            <Icon className="h-4 w-4" /> {children}
        </p>
    );
}

/** The rest of the examiner's verdict: diagnosis, what worked, work on, mark boosters. */
function VerdictBody({ verdict, strengths }: { verdict: AnyRecord; strengths: string[] }) {
    const workOn = asArray<string>(verdict.work_on);
    const boosters = asArray<AnyRecord>(verdict.mark_boosters);
    return (
        <>
            {asText(verdict.diagnosis) && <p className="mt-3 text-[15px] leading-relaxed text-ev-text/90">{verdict.diagnosis}</p>}

            <div className="mt-5 space-y-5 border-t border-ev-border pt-5">
                {strengths.length > 0 && (
                    <div>
                        <VerdictLabel icon={ThumbsUp} tone="text-ev-success">What worked</VerdictLabel>
                        <BulletList items={strengths} marker="success" />
                    </div>
                )}
                {workOn.length > 0 && (
                    <div>
                        <VerdictLabel icon={Target} tone="text-ev-danger">Work on</VerdictLabel>
                        <ol className="space-y-2.5">
                            {workOn.map((w, i) => (
                                <li key={i} className="flex gap-3 text-sm leading-relaxed text-ev-text">
                                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ev-danger/10 text-[11px] font-bold text-ev-danger">
                                        {i + 1}
                                    </span>
                                    <span>{w}</span>
                                </li>
                            ))}
                        </ol>
                    </div>
                )}
                {boosters.length > 0 && (
                    <div>
                        <VerdictLabel icon={Sparkles} tone="text-ev-accent">Mark boosters</VerdictLabel>
                        <div role="list" className="space-y-2 text-sm">
                            {boosters.map((b, i) => {
                                const where = asText(b.where);
                                const why = asText(b.why_it_helps);
                                return (
                                    <div role="listitem" key={i} className="flex gap-2.5">
                                        <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-ev-accent" />
                                        <span className="text-ev-text/90">
                                            <span className="font-semibold text-ev-text">{asText(b.add)}</span>
                                            {(where || why) && (
                                                <span className="mt-0.5 block text-ev-muted">
                                                    {where && <span className="font-medium text-ev-text/80">{where}</span>}
                                                    {where && why && " · "}
                                                    {why}
                                                </span>
                                            )}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                        <p className="mt-2 text-xs text-ev-muted">Recent developments are in the Current affairs section below.</p>
                    </div>
                )}
            </div>
        </>
    );
}

type Tally = { value: number; label: string; tone: "success" | "danger" | "warning" };

/** One quiet line of counts, coloured only by its icons. Replaces the four coloured tiles. */
function TallyLine({ items }: { items: Tally[] }) {
    const icon = { success: CheckCircle2, danger: CircleX, warning: CircleAlert } as const;
    const color = { success: "text-ev-success", danger: "text-ev-danger", warning: "text-ev-warning" } as const;
    return (
        <div role="list" className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-ev-muted">
            {items.map((t) => {
                const Icon = icon[t.tone];
                return (
                    <div role="listitem" key={t.label} className="flex items-center gap-1.5">
                        <Icon className={cn("h-4 w-4", color[t.tone])} aria-hidden />
                        <span className="font-semibold tabular-nums text-ev-text">{t.value}</span>
                        {t.label.toLowerCase()}
                    </div>
                );
            })}
        </div>
    );
}

/** The top of a report: the question, the habit, then the verdict with the pen-marked score.
    One card, so the eye lands on the score and the top line first. */
function ReportHero({
    paper,
    meta,
    question,
    tip,
    verdict,
    strengths,
    tally,
}: {
    paper: string;
    meta: string[];
    question: string;
    tip: string;
    verdict: AnyRecord;
    strengths: string[];
    tally: Tally[];
}) {
    const score: AnyRecord = verdict.score ?? {};
    const hasScore = typeof score.from === "number" && typeof score.to === "number";
    const [more, setMore] = useState(true);
    return (
        <section className="overflow-hidden rounded-3xl border border-ev-border bg-ev-surface shadow-sm">
            {/* Question */}
            <div className="px-4 pt-4 sm:px-6 sm:pt-6">
                {(paper || meta.length > 0) && (
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ev-muted">
                        {paper && <span className="rounded-md bg-ev-accent/10 px-1.5 py-0.5 font-semibold text-ev-accent">{paper}</span>}
                        {meta.map((m, i) => (
                            <span key={i}>{m}</span>
                        ))}
                    </p>
                )}
                <h2 className="mt-2 text-[15px] font-medium leading-snug text-ev-text/85 sm:text-base">{question}</h2>
            </div>

            {/* Habit: a sticky note between the question and the verdict */}
            {tip && (
                <div className="mx-4 mt-4 flex gap-2.5 rounded-r-xl border-l-4 bg-ev-accent/[0.07] px-3 py-2.5 sm:mx-6" style={{ borderLeftColor: "hsl(var(--accent))" }}>
                    <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-ev-accent" aria-hidden />
                    <p className="text-[13px] leading-relaxed text-ev-text sm:text-sm">
                        <span className="font-semibold text-ev-accent">Habit for your next answer: </span>
                        {tip}
                    </p>
                </div>
            )}

            {/* Verdict: the one loud thing on the page */}
            <div className="mt-4 border-t border-ev-border px-4 pt-4 sm:px-6 sm:pt-5">
                <div className="flex items-start gap-3 sm:gap-5">
                    <p className="min-w-0 flex-1 text-lg font-bold leading-snug tracking-tight text-ev-text sm:text-xl">{verdict.top_line}</p>
                    {hasScore && (
                        <div className="flex shrink-0 flex-col items-center">
                            <ExaminerMark from={score.from} to={score.to} outOf={typeof score.out_of === "number" ? score.out_of : 10} />
                            <p className="text-xs text-ev-muted">Likely score</p>
                        </div>
                    )}
                </div>
                {asText(score.why) && <p className="mt-2 text-sm leading-relaxed text-ev-muted">{score.why}</p>}
                {tally.length > 0 && (
                    <div className="mt-4">
                        <TallyLine items={tally} />
                    </div>
                )}
            </div>

            {/* Examiner's notes, folded under the verdict */}
            <div className="mt-4 border-t border-ev-border">
                <button
                    type="button"
                    onClick={() => setMore((o) => !o)}
                    aria-expanded={more}
                    className="flex min-h-[48px] w-full items-center gap-2 px-4 text-left text-sm font-semibold text-ev-text transition-colors hover:bg-ev-subtle/60 sm:px-6"
                >
                    <MessageSquareQuote className="h-4 w-4 text-ev-accent" aria-hidden />
                    <span className="flex-1">Examiner&apos;s notes</span>
                    <motion.span animate={{ rotate: more ? 180 : 0 }} transition={{ duration: 0.2 }}>
                        <ChevronDown className="h-4 w-4 text-ev-muted" />
                    </motion.span>
                </button>
                <AnimatePresence initial={false}>
                    {more && (
                        <motion.div
                            key="notes"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.25, ease: "easeInOut" }}
                            className="overflow-hidden"
                        >
                            <div className="px-4 pb-5 sm:px-6 sm:pb-6 [&>*:first-child]:mt-0">
                                <VerdictBody verdict={verdict} strengths={strengths} />
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </section>
    );
}

/** Turns a syllabus key such as "Physical_Geography" into "Physical geography". */
function prettyLabel(value: unknown): string {
    const t = String(value ?? "").replace(/_/g, " ").trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : t;
}

function TopFixQuote({ line }: { line: AnyRecord }) {
    const photo = usePhotoBox(line.you_wrote);
    const note = asText(line.margin_note);
    if (photo) {
        return (
            <div className="my-1.5 space-y-1.5">
                <PhotoStrip url={photo.url} box={photo.box} alt={`You wrote: ${asText(line.you_wrote)}`} />
                {note && <MarginNote className="block">{note}</MarginNote>}
            </div>
        );
    }
    return asText(line.you_wrote) ? <p className="italic text-ev-muted">“{line.you_wrote}”</p> : null;
}

/** Quick view: the top fixes from the review, with one button to open everything. */
function TopFixesCard({ items, onShowAll }: { items: AnyRecord[]; onShowAll: () => void }) {
    const button = (
        <>
            <button
                type="button"
                onClick={onShowAll}
                className="w-full rounded-xl bg-ev-accent px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-ev-accent-hover"
            >
                See the full review
            </button>
            <p className="mt-2 text-center text-xs text-ev-muted">
                Part-by-part review, fact check, diagrams, presentation, directive, current affairs and the ideal structure
            </p>
        </>
    );
    if (items.length === 0) return <div className="rounded-2xl border border-ev-border bg-ev-surface p-4 shadow-sm sm:p-6">{button}</div>;
    return (
        <Fold
            labelClassName="text-ev-danger"
            label={
                <>
                    <Target className="h-4 w-4" /> Top fixes from the full review
                </>
            }
            footer={button}
        >
            <ul className="space-y-3">
                {items.map((it, i) => {
                    const line = asArray<AnyRecord>(it.your_lines)[0];
                    const fix = asText(it.fix) || asText(line?.fix);
                    return (
                        <li key={i} className="rounded-lg bg-ev-subtle p-3 text-sm leading-relaxed">
                            <div className="mb-1 flex flex-wrap items-center gap-2">
                                <SeverityTag severity={asText(it.severity)} />
                                <span className="font-semibold text-ev-text">{asText(it.element)}</span>
                            </div>
                            {line && <TopFixQuote line={line} />}
                            {fix && (
                                <p className="mt-1 text-ev-text/90">
                                    <span className="font-semibold text-ev-success">Fix: </span>
                                    {fix}
                                </p>
                            )}
                        </li>
                    );
                })}
            </ul>
        </Fold>
    );
}

function topFixes(groups: AnyRecord[], n = 3): Set<AnyRecord> {
    return new Set(
        groups
            .flatMap((g) => asArray<AnyRecord>(g.items))
            .filter((it) => it.status !== "covered" && (it.severity === "critical" || it.severity === "high"))
            .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9))
            .slice(0, n),
    );
}

/* ── The report ───────────────────────────────────────────────── */

export function EvaluationReport({ result }: { result: AnyRecord }) {
    const fb: AnyRecord = result.feedback ?? {};
    const id: AnyRecord = result.paper_and_subject_identification ?? {};
    const blueprint: AnyRecord = fb.examiner_expectation_blueprint ?? {};
    const structure: AnyRecord = blueprint.ideal_logical_structure ?? {};
    const sections: AnyRecord = fb.section_wise_assessment ?? {};
    const directive: AnyRecord | null = fb.directive_alignment ?? null;
    const ca: AnyRecord | null = fb.current_affairs_feedback ?? null;

    const strengths = asArray<string>(fb.strengths);
    const verdict: AnyRecord | null = fb.verdict && typeof fb.verdict === "object" && asText(fb.verdict.top_line) ? fb.verdict : null;
    const gaps = asArray<AnyRecord>(fb.critical_gaps_and_remedies);
    const margin = asArray<AnyRecord>(fb.margin_comments);
    const highCount = margin.filter((m) => m.severity === "high").length;
    const secondary = Array.isArray(id.secondary_domain) ? id.secondary_domain : id.secondary_domain ? [id.secondary_domain] : [];
    const [severityFilter, setSeverityFilter] = useState<"all" | "high" | "medium" | "low">("all");
    const shownMargin = severityFilter === "all" ? margin : margin.filter((m) => m.severity === severityFilter);

    // New evaluations have one merged review; older ones keep the old sections.
    const review = asArray<AnyRecord>(fb.answer_vs_ideal);
    const merged = review.length > 0;
    const reviewItems = review.flatMap((g) => asArray<AnyRecord>(g.items));
    const criticalCount = reviewItems.filter((it) => it.status !== "covered" && it.severity === "critical").length;
    const missingCount = reviewItems.filter((it) => it.status === "missing").length;
    const weakCount = reviewItems.filter((it) => it.status === "weak").length;
    // Quick view: verdict, habit and top fixes first; the full review one tap away. Nothing is removed.
    // Checked copy: the whole answer with red boxes and every note, when the photos have boxes.
    const photo = usePhotoPages();
    const canCheck = merged && photo.boxes.size > 0 && photo.pages.some((p) => p.url && p.contentType.startsWith("image/"));
    const [view, setView] = useState<"dashboard" | "page">("dashboard");
    const pageView = canCheck && view === "page";
    const [fullReview, setFullReview] = useState(false);
    const showFull = !merged || fullReview;
    const top = merged ? topFixes(review) : new Set<AnyRecord>();
    const factErrors = asArray<AnyRecord>(fb.fact_errors);
    const presentation = asArray<AnyRecord>(fb.presentation);

    return (
        <motion.div
            initial="hidden"
            animate="show"
            variants={{ show: { transition: { staggerChildren: 0.07 } } }}
            className="space-y-4"
        >
            {/* Summary (older evaluations without a verdict) */}
            {!verdict && (
            <motion.div variants={item}>
            <Fold
                label={
                    <>
                        <ListChecks className="h-4 w-4 text-ev-accent" /> Question and summary
                    </>
                }
            >
            <div className="-mx-4 -mb-4 overflow-hidden sm:-mx-6 sm:-mb-6">
                <div className="bg-gradient-to-br from-ev-accent/10 via-transparent to-transparent px-4 pb-4 sm:px-6 sm:pb-6">
                    <motion.div
                        className="mb-3 flex flex-wrap gap-2"
                        variants={{ hidden: {}, show: { transition: { staggerChildren: 0.06, delayChildren: 0.15 } } }}
                    >
                        {id.gs_paper && <Chip tone="accent">{id.gs_paper}</Chip>}
                        {(id.subject_domain || id.primary_domain) && <Chip>{prettyLabel(id.subject_domain || id.primary_domain)}</Chip>}
                        {secondary.map((s: string, i: number) => <Chip key={i}>{prettyLabel(s)}</Chip>)}
                        {result.marks && <Chip>{result.marks} marks</Chip>}
                        {result.word_count && (
                            <Chip>
                                {result.words_written ? `≈${result.words_written} of ${result.word_count} words` : `${result.word_count}-word limit`}
                            </Chip>
                        )}
                    </motion.div>
                    <p className="text-xs font-medium uppercase tracking-wide text-ev-muted">Question</p>
                    <h2 className="mt-1 text-base font-semibold leading-snug text-ev-text sm:text-lg">
                        {result.question || "Question read from your answer sheet"}
                    </h2>
                </div>
                <div className={cn("grid gap-2 border-t border-ev-border p-3 sm:gap-3 sm:p-4", merged ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
                    {merged ? (
                        <>
                            <Stat value={strengths.length} label="Strengths" tone="success" />
                            <Stat value={criticalCount} label="Critical" tone="danger" />
                            <Stat value={missingCount} label="Missing" tone="danger" />
                            <Stat value={weakCount} label="Weak" tone="warning" />
                        </>
                    ) : (
                        <>
                            <Stat value={strengths.length} label="Strengths" tone="success" />
                            <Stat value={gaps.length} label="Critical gaps" tone="danger" />
                            <Stat value={highCount} label="High-severity notes" tone="warning" />
                        </>
                    )}
                </div>
            </div>
            </Fold>
            </motion.div>
            )}

            {/* Verdict: one hero card for new evaluations, the older cards otherwise */}
            {verdict ? (
                <motion.div variants={item} className="space-y-4">
                    <ReportHero
                        paper={asText(id.gs_paper)}
                        meta={[
                            prettyLabel(id.subject_domain || id.primary_domain),
                            ...secondary.map((x: string) => prettyLabel(x)),
                            result.marks ? `${result.marks} marks` : "",
                            result.word_count
                                ? result.words_written
                                    ? `≈${result.words_written} of ${result.word_count} words`
                                    : `${result.word_count}-word limit`
                                : "",
                        ].filter(Boolean)}
                        question={result.question || "Question read from your answer sheet"}
                        tip={asText(fb.strategy_tip)}
                        verdict={verdict}
                        strengths={strengths}
                        tally={
                            merged
                                ? [
                                      { value: strengths.length, label: "Strengths", tone: "success" },
                                      { value: criticalCount, label: "Critical", tone: "danger" },
                                      { value: missingCount, label: "Missing", tone: "danger" },
                                      { value: weakCount, label: "Weak", tone: "warning" },
                                  ]
                                : [
                                      { value: strengths.length, label: "Strengths", tone: "success" },
                                      { value: gaps.length, label: "Critical gaps", tone: "danger" },
                                      { value: highCount, label: "High-severity notes", tone: "warning" },
                                  ]
                        }
                    />
                    {merged && !fullReview && <TopFixesCard items={[...top]} onShowAll={() => setFullReview(true)} />}
                </motion.div>
            ) : (
                <>
            {/* Verdict + tip */}
            {(asText(fb.overall_assessment) || asText(fb.strategy_tip)) && (
                <motion.div variants={item} className="grid gap-4 md:grid-cols-5">
                    {asText(fb.overall_assessment) && (
                        <div className="rounded-2xl border border-ev-border bg-ev-surface p-4 shadow-sm sm:p-5 md:col-span-3">
                            <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ev-muted">
                                <MessageSquareQuote className="h-4 w-4 text-ev-accent" /> Examiner&apos;s verdict
                            </p>
                            <p className="text-[15px] leading-relaxed text-ev-text">{fb.overall_assessment}</p>
                        </div>
                    )}
                    {asText(fb.strategy_tip) && (
                        <div className="rounded-2xl border border-ev-accent/25 bg-ev-accent/10 p-5 md:col-span-2">
                            <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ev-accent">
                                <Lightbulb className="h-4 w-4" /> Strategy tip
                            </p>
                            <p className="text-sm leading-relaxed text-ev-text">{fb.strategy_tip}</p>
                        </div>
                    )}
                </motion.div>
            )}

            {/* Strengths and gaps */}
            <motion.div variants={item} className={cn("grid gap-4", !merged && "md:grid-cols-2")}>
                <div className="rounded-2xl border border-ev-border bg-ev-surface p-4 shadow-sm sm:p-5">
                    <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-ev-text">
                        <ThumbsUp className="h-4 w-4 text-ev-success" /> What worked
                    </p>
                    {strengths.length ? (
                        <BulletList items={strengths} marker="success" />
                    ) : (
                        <p className="text-sm italic text-ev-muted">No clear strengths identified.</p>
                    )}
                </div>
                {!merged && (
                <div className="rounded-2xl border border-ev-border bg-ev-surface p-4 shadow-sm sm:p-5">
                    <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-ev-text">
                        <AlertTriangle className="h-4 w-4 text-ev-danger" /> Critical gaps and fixes
                    </p>
                    {gaps.length ? (
                        <div className="space-y-3">
                            {gaps.map((g, i) => (
                                <div key={i} className="rounded-lg bg-ev-subtle p-3">
                                    <p className="text-sm text-ev-text">{g.gap}</p>
                                    {g.remedy && (
                                        <p className="mt-2 border-t border-ev-border pt-2 text-sm text-ev-muted">
                                            <span className="font-semibold text-ev-success">Fix: </span>
                                            {g.remedy}
                                        </p>
                                    )}
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="text-sm italic text-ev-muted">No critical gaps identified.</p>
                    )}
                </div>
                )}
            </motion.div>

                </>
            )}

            {showFull && (
            <>
            {/* Examiner blueprint */}
            {(asArray(blueprint.key_demands_of_the_question).length > 0 || structure.introduction || asArray(blueprint.non_negotiables).length > 0) && (
                <Section icon={Target} title="What the examiner expected" tone="success" subtitle="The blueprint a top answer follows" defaultOpen={false}>
                    <div className="space-y-6">
                        {asArray<string>(blueprint.key_demands_of_the_question).length > 0 && (
                            <div>
                                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ev-muted">Key demands</h4>
                                <BulletList items={asArray<string>(blueprint.key_demands_of_the_question)} />
                            </div>
                        )}
                        {(structure.introduction || structure.body || structure.conclusion) && (
                            <div>
                                <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ev-muted">Ideal structure</h4>
                                <div role="list">
                                    {(["introduction", "body", "conclusion"] as const).map((part, i, arr) =>
                                        structure[part] ? (
                                            <div role="listitem" key={part} className="relative flex gap-3 pb-4 last:pb-0">
                                                {i < arr.length - 1 && <span className="absolute left-[11px] top-6 h-full w-px bg-ev-border" />}
                                                <span className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ev-accent/10 text-xs font-semibold text-ev-accent">
                                                    {i + 1}
                                                </span>
                                                <div>
                                                    <p className="text-sm font-semibold capitalize text-ev-text">{part}</p>
                                                    <BlueprintLines text={formatBlueprintText(structure[part])} />
                                                </div>
                                            </div>
                                        ) : null,
                                    )}
                                </div>
                            </div>
                        )}
                        {asArray<string>(blueprint.non_negotiables).length > 0 && (
                            <div>
                                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ev-muted">Must-haves</h4>
                                <BulletList items={asArray<string>(blueprint.non_negotiables)} marker="danger" />
                            </div>
                        )}
                    </div>
                </Section>
            )}

            {/* Merged review */}
            {merged && (
                <Section icon={ListChecks} title="Your answer vs the ideal" tone="danger" subtitle="Part by part: what you covered, what was weak or missing, and the fix" count={reviewItems.length}>
                    {canCheck && (
                        <div className="mb-4 flex rounded-xl bg-ev-subtle p-1" role="tablist" aria-label="How to show the review">
                            {(["dashboard", "page"] as const).map((v) => (
                                <button
                                    key={v}
                                    type="button"
                                    role="tab"
                                    aria-selected={view === v}
                                    onClick={() => setView(v)}
                                    className={cn(
                                        "relative flex-1 rounded-lg py-2 text-sm font-semibold transition-colors",
                                        view === v ? "text-ev-text" : "text-ev-muted hover:text-ev-text",
                                    )}
                                >
                                    {/* The white pill slides to the picked view */}
                                    {view === v && (
                                        <motion.span
                                            layoutId="review-view-pill"
                                            transition={{ type: "spring", stiffness: 500, damping: 36 }}
                                            className="absolute inset-0 rounded-lg bg-ev-surface shadow-sm"
                                        />
                                    )}
                                    <span className="relative">{v === "dashboard" ? "Dashboard view" : "Page view"}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.div
                            key={pageView ? "page" : "dashboard"}
                            initial={{ opacity: 0, x: pageView ? 16 : -16 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: pageView ? -16 : 16 }}
                            transition={{ duration: 0.18 }}
                        >
                            {pageView ? <CheckedCopy fb={fb} top={top} /> : <AnswerVsIdeal groups={review} top={top} structure={structure} />}
                        </motion.div>
                    </AnimatePresence>
                </Section>
            )}

            {merged && !pageView && factErrors.length > 0 && (
                <Section icon={CircleX} title="Fact check" tone="danger" subtitle="Facts to correct" count={factErrors.length}>
                    <div className="divide-y divide-ev-border">
                        {factErrors.map((f, i) => (
                            <div key={i} className="space-y-1.5 py-3 text-sm">
                                <FactQuote f={f} />
                                {asText(f.correct) && (
                                    <p className="text-ev-text/90">
                                        <span className="font-semibold text-ev-success">Correct: </span>
                                        {f.correct}
                                    </p>
                                )}
                                {asText(f.why_it_matters) && <p className="text-ev-muted">{f.why_it_matters}</p>}
                            </div>
                        ))}
                    </div>
                </Section>
            )}

            {merged && !pageView && fb.visual_feedback && (
                <Section icon={ImageIcon} title="Maps and diagrams" tone="info" subtitle="Would a visual earn marks here?">
                    <VisualFeedback value={fb.visual_feedback} />
                </Section>
            )}

            {merged && !pageView && presentation.length > 0 && (
                <Section icon={PenLine} title="Presentation" tone="info" subtitle="Tone, wording and layout" count={presentation.length} defaultOpen={false}>
                    <div className="divide-y divide-ev-border">
                        {presentation.map((pItem, i) => (
                            <div key={i} className="space-y-1.5 py-3 text-sm">
                                <PresentationQuote p={pItem} />
                                {asText(pItem.comment) && <p className="text-ev-text/90">{pItem.comment}</p>}
                                {asText(pItem.fix) && (
                                    <p className="text-ev-text/90">
                                        <span className="font-semibold text-ev-success">Fix: </span>
                                        {pItem.fix}
                                    </p>
                                )}
                            </div>
                        ))}
                    </div>
                </Section>
            )}

            {/* Margin comments */}
            {margin.length > 0 && (
                <Section icon={BookOpenCheck} title="Margin comments" tone="danger" subtitle="What an examiner would write beside your answer" count={margin.length}>
                    <div className="mb-4 flex flex-wrap gap-1.5">
                        {(["all", "high", "medium", "low"] as const).map((s) => {
                            const n = s === "all" ? margin.length : margin.filter((m) => m.severity === s).length;
                            if (s !== "all" && n === 0) return null;
                            return (
                                <button
                                    key={s}
                                    type="button"
                                    onClick={() => setSeverityFilter(s)}
                                    className={cn(
                                        "rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                                        severityFilter === s
                                            ? "bg-ev-accent text-white"
                                            : "bg-ev-subtle text-ev-muted hover:text-ev-text",
                                    )}
                                >
                                    {s === "all" ? "All" : SEVERITY_STYLE[s].label} · {n}
                                </button>
                            );
                        })}
                    </div>
                    <motion.div layout className="space-y-3">
                        <AnimatePresence initial={false} mode="popLayout">
                            {shownMargin.map((c, i) => {
                                const sev = SEVERITY_STYLE[c.severity] ?? SEVERITY_STYLE.low;
                                return (
                                    <motion.div
                                        key={`${c.anchor_text}-${i}`}
                                        layout
                                        initial={{ opacity: 0, scale: 0.98 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit={{ opacity: 0, scale: 0.98 }}
                                        transition={{ duration: 0.18 }}
                                        className="relative overflow-hidden rounded-xl border border-ev-border bg-ev-bg p-3.5 pl-4.5 sm:p-4 sm:pl-5"
                                    >
                                        <span className={cn("absolute inset-y-0 left-0 w-1", sev.bar)} />
                                        <div className="mb-2 flex flex-wrap items-center gap-2">
                                            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", sev.badge)}>{sev.label}</span>
                                            {c.comment_type && (
                                                <span className="text-[11px] font-medium uppercase tracking-wide text-ev-muted">
                                                    {String(c.comment_type).replace(/_/g, " ")}
                                                </span>
                                            )}
                                        </div>
                                        {c.anchor_text && (
                                            <blockquote className="mb-2 border-l-2 border-ev-border pl-3 text-sm italic text-ev-muted">
                                                “{c.anchor_text}”
                                            </blockquote>
                                        )}
                                        <p className="text-sm text-ev-text">{c.comment}</p>
                                        {c.suggested_fix && (
                                            <p className="mt-2 text-sm text-ev-muted">
                                                <span className="font-semibold text-ev-accent">Try: </span>
                                                {c.suggested_fix}
                                            </p>
                                        )}
                                    </motion.div>
                                );
                            })}
                        </AnimatePresence>
                    </motion.div>
                </Section>
            )}

            {/* Directive */}
            {directive && (directive.directive_identified || directive.alignment_assessment) && (
                <Section icon={Compass} title="Directive alignment" tone="warning" subtitle="Did the answer do what the question asked?" defaultOpen={false}>
                    {directive.directive_identified && (
                        <div className="mb-3 flex flex-wrap items-center gap-2">
                            <span className="text-ev-muted">Directive:</span>
                            <Chip tone="accent">{directive.directive_identified}</Chip>
                            {asArray<string>(directive.issues_if_any)
                                .filter((t) => typeof t === "string" && t.trim() && t.length <= 80)
                                .map((t, i) => (
                                    <span key={i} className="rounded-full bg-ev-warning/10 px-2.5 py-0.5 text-xs font-medium text-ev-warning">
                                        {t}
                                    </span>
                                ))}
                        </div>
                    )}
                    {asText(directive.alignment_assessment) && <BlueprintLines text={directive.alignment_assessment} />}
                    {directive.how_to_improve && (
                        <div className="mt-4 rounded-lg bg-ev-subtle p-3">
                            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ev-muted">How to improve</p>
                            <p className="whitespace-pre-line font-semibold text-ev-text">{directive.how_to_improve}</p>
                        </div>
                    )}
                </Section>
            )}

            {/* Section-wise */}
            {(sections.introduction || sections.body || sections.conclusion) && (
                <Section icon={Sparkles} title="Section by section" subtitle="Introduction, body and conclusion" defaultOpen={false}>
                    <div className="space-y-4">
                        {(["introduction", "body", "conclusion"] as const).map((part) =>
                            sections[part] ? (
                                <div key={part}>
                                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ev-muted">{part}</p>
                                    <p className="text-ev-text/90">{sections[part]}</p>
                                </div>
                            ) : null,
                        )}
                        {asText(fb.evidence_feedback) && (
                            <div className="border-t border-ev-border pt-4">
                                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ev-muted">Evidence</p>
                                <p className="text-ev-text/90">{fb.evidence_feedback}</p>
                            </div>
                        )}
                        {asText(fb.visual_feedback) && (
                            <div>
                                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ev-muted">Maps and diagrams</p>
                                <p className="text-ev-text/90">{fb.visual_feedback}</p>
                            </div>
                        )}
                    </div>
                </Section>
            )}

            {/* Current affairs */}
            {ca && (
                <Section icon={Newspaper} title="Current affairs" tone="plum" subtitle="How well recent developments were used" defaultOpen={false}>
                    <CurrentAffairs ca={ca} addOnPages={pageView} />
                </Section>
            )}
            </>
            )}

            {merged && fullReview && (
                <div className="flex justify-center">
                    <button
                        type="button"
                        onClick={() => {
                            setFullReview(false);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-ev-muted transition-colors hover:text-ev-text"
                    >
                        Back to the quick view
                    </button>
                </div>
            )}
        </motion.div>
    );
}
