"use client";

import { ReactNode, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { quoteFromWhere } from "@convex/evaluation/lineBoxes";
import { MarginNote, photoKey, usePhotoPages } from "@/components/evaluate/PhotoStrip";
import { FixOptions, GroupSummary, SeverityTag, VERDICT_STYLE, YouDrew } from "@/components/evaluate/EvaluationReport";

/* The whole answer, page by page, like a checked copy: numbered red boxes on the
   student's own lines, and every note beside the line (laptop) or right under it
   (phone). Built only from the existing report output; nothing is shortened.
   Notes with no line to box (missing points, part summaries) go after the last
   boxed line of their part; anything with no part goes in "Whole-answer notes". */

type AnyRecord = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Box = [number, number, number, number];
const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const asText = (v: unknown): string => (typeof v === "string" ? v : "");
const RED = "#d0201a";

/** A page as shown: a whole photo, or one half of a two-page spread. */
type SubPage = { file: number; url: string; x0: number; x1: number; ar: number };
type Note = { key: string; boxed: boolean; node: ReactNode };

function Card({ num, title, tone = "red", children }: { num?: number; title?: ReactNode; tone?: "red" | "green" | "blue"; children: ReactNode }) {
    const border = tone === "red" ? "border-l-[#d0201a]" : tone === "green" ? "border-l-ev-success" : "border-l-ev-info";
    return (
        <div className={cn("space-y-1.5 rounded-r-lg border-l-[3px] bg-ev-surface px-3 py-2.5 text-sm leading-relaxed shadow-sm", border)}>
            {(num || title) && (
                <div className="flex flex-wrap items-center gap-2">
                    {num ? (
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold" style={{ borderColor: RED, color: RED }}>
                            {num}
                        </span>
                    ) : null}
                    {title}
                </div>
            )}
            {children}
        </div>
    );
}

function Chip({ children, cls }: { children: ReactNode; cls?: string }) {
    return <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize", cls ?? "bg-ev-subtle text-ev-muted")}>{children}</span>;
}

function Fix({ label = "Fix", text }: { label?: string; text: unknown }) {
    if (!asText(text)) return null;
    return (
        <p className="text-ev-text/90">
            <span className="font-semibold text-ev-success">{label}: </span>
            {asText(text)}
        </p>
    );
}

const TopFix = () => <Chip cls="bg-ev-accent/15 text-ev-accent uppercase tracking-wide">Top fix</Chip>;
const StatusChip = ({ status }: { status: unknown }) =>
    asText(status) ? <Chip cls={status === "missing" ? "bg-ev-danger/10 text-ev-danger" : "bg-ev-warning/10 text-ev-warning"}>{asText(status)}</Chip> : null;

function LineNote({ line, item, num, top }: { line: AnyRecord; item: AnyRecord; num?: number; top?: boolean }) {
    const evidence = asText(line.evidence);
    return (
        <Card
            num={num}
            title={
                <>
                    {asText(line.margin_note) && <MarginNote>{line.margin_note}</MarginNote>}
                    <SeverityTag severity={asText(item.severity)} />
                    {top && <TopFix />}
                    {asText(item.status) !== asText(line.verdict) && <StatusChip status={item.status} />}
                    {asText(line.verdict) && <Chip cls={VERDICT_STYLE[line.verdict]}>{line.verdict}</Chip>}
                    {evidence && evidence !== "not needed" && <Chip cls="bg-ev-info/10 text-ev-info">Evidence {evidence}</Chip>}
                </>
            }
        >
            <p className="text-xs font-semibold text-ev-muted">{asText(item.element)}</p>
            {!num && asText(line.you_wrote) && <p className="italic text-ev-muted">“{line.you_wrote}”</p>}
            {asText(line.comment) && <p className="text-ev-text/90">{line.comment}</p>}
            <Fix text={line.fix} />
            <FixOptions options={line.options} />
        </Card>
    );
}

function MissingNote({ item, top }: { item: AnyRecord; top?: boolean }) {
    return (
        <Card
            title={
                <>
                    <MarginNote>^ {item.status === "missing" ? "Missing" : "Weak"}: {asText(item.element)}</MarginNote>
                    <SeverityTag severity={asText(item.severity)} />
                    {top && <TopFix />}
                    <StatusChip status={item.status} />
                </>
            }
        >
            {asText(item.comment) && <p className="text-ev-text/90">{item.comment}</p>}
            <Fix text={item.fix} />
            <FixOptions options={item.options} />
        </Card>
    );
}

function FactNote({ f, num }: { f: AnyRecord; num?: number }) {
    return (
        <Card num={num} title={<>{asText(f.margin_note) && <MarginNote>{f.margin_note}</MarginNote>}<Chip cls={VERDICT_STYLE["wrong fact"]}>wrong fact</Chip></>}>
            {!num && asText(f.you_wrote) && <p className="italic text-ev-muted">“{f.you_wrote}”</p>}
            <Fix label="Correct" text={f.correct} />
            {asText(f.why_it_matters) && <p className="text-ev-muted">{f.why_it_matters}</p>}
        </Card>
    );
}

function PresentationNote({ p, num }: { p: AnyRecord; num?: number }) {
    return (
        <Card num={num} tone="blue" title={<><Chip cls="bg-ev-info/10 text-ev-info">Presentation</Chip><SeverityTag severity={asText(p.severity)} /></>}>
            {!num && asText(p.you_wrote) && <p className="italic text-ev-muted">“{p.you_wrote}”</p>}
            {asText(p.comment) && <p className="text-ev-text/90">{p.comment}</p>}
            <Fix text={p.fix} />
        </Card>
    );
}

function CaNote({ a, num }: { a: AnyRecord; num?: number }) {
    return (
        <Card num={num} tone="green" title={<><MarginNote>Add this here</MarginNote><Chip cls="bg-ev-plum/10 text-ev-plum">{asText(a.level) || "current affairs"}</Chip></>}>
            <p className="font-medium text-ev-text">
                {asText(a.development)}
                {asText(a.date) && <span className="font-normal text-ev-muted"> · {a.date}</span>}
            </p>
            {asText(a.where) && <p className="text-ev-muted">Where: {a.where}</p>}
            <Fix label="How to link" text={a.how_to_link} />
            {asText(a.why) && <p className="text-ev-muted">Adds: {a.why}</p>}
        </Card>
    );
}

function VisualNotes({ v }: { v: AnyRecord }) {
    const drew = v.you_drew && typeof v.you_drew === "object" ? (v.you_drew as AnyRecord) : null;
    const adds = asArray<AnyRecord>(v.could_add);
    return (
        <Card tone="blue" title={<><MarginNote>Diagram</MarginNote>{asText(v.needed) && <Chip cls="bg-ev-info/10 text-ev-info">Needed: {v.needed}</Chip>}</>}>
            {drew && asText(drew.verdict) !== "none" && <YouDrew d={drew} />}
            {adds.map((d, i) => (
                <div key={i} className="space-y-0.5">
                    <p>
                        <span className="font-semibold text-ev-accent">Could add ({asText(d.visual) || "visual"}): </span>
                        {asText(d.what)}
                    </p>
                    {asText(d.where) && <p className="text-ev-muted">Where: {d.where}</p>}
                    {asText(d.why_it_helps) && <p className="text-ev-muted">Why it helps: {d.why_it_helps}</p>}
                </div>
            ))}
        </Card>
    );
}

/** Part name in a "where" ("Part 2 > …", "Conclusion / Way ahead") → index of that review group. */
function groupForWhere(where: string, groups: AnyRecord[]): number {
    const w = where.toLowerCase();
    const part = w.match(/part\s*(\d+)/);
    return groups.findIndex((g) => {
        const name = asText(g.group).toLowerCase();
        if (part) return name.includes(`part ${part[1]}`);
        return (w.includes("intro") && name.includes("intro")) || (w.includes("conclu") && name.includes("conclu"));
    });
}

/** One horizontal slice of a page, with the red boxes that fall inside it. Pure CSS, so it scales with the column. */
function Slice({ sp, y0, y1, marks }: { sp: SubPage; y0: number; y1: number; marks: { box: Box; num: number }[] }) {
    const w = sp.x1 - sp.x0;
    const h = y1 - y0;
    if (h <= 0) return null;
    const pct = (n: number) => `${n}%`;
    return (
        <div className="relative w-full overflow-hidden bg-white" style={{ aspectRatio: `${sp.ar * 1000} / ${h}` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
                src={sp.url}
                alt=""
                draggable={false}
                className="absolute max-w-none select-none"
                style={{ width: pct((1000 / w) * 100), height: pct((1000 / h) * 100), left: pct((-sp.x0 / w) * 100), top: pct((-y0 / h) * 100) }}
            />
            {marks
                .filter((m) => m.box[2] > y0 && m.box[0] < y1)
                .map((m, i) => {
                    const [ymin, xmin, ymax, xmax] = m.box;
                    return (
                        <span key={i} aria-hidden>
                            <span
                                className="pointer-events-none absolute rounded-[6px_9px_5px_8px]"
                                style={{
                                    border: `2px solid ${RED}`,
                                    left: pct(((xmin - sp.x0) / w) * 100 - 0.8),
                                    top: pct(((ymin - y0) / h) * 100 - 0.6),
                                    width: pct(((xmax - xmin) / w) * 100 + 1.6),
                                    height: pct(((ymax - ymin) / h) * 100 + 1.2),
                                }}
                            />
                            <span
                                className="pointer-events-none absolute flex h-[22px] w-[22px] items-center justify-center rounded-full bg-white/85 text-[12px] font-bold"
                                style={{ border: `2px solid ${RED}`, color: RED, left: `max(2px, calc(${pct(((xmin - sp.x0) / w) * 100)} - 26px))`, top: pct(((ymin - y0) / h) * 100) }}
                            >
                                {m.num}
                            </span>
                        </span>
                    );
                })}
        </div>
    );
}

export function CheckedCopy({ fb, top }: { fb: AnyRecord; top: Set<AnyRecord> }) {
    const { pages, boxes } = usePhotoPages();
    // Natural size of each photo, to split two-page spreads and keep the page's shape.
    const [sizes, setSizes] = useState<Record<number, { w: number; h: number }>>({});

    const subPages: SubPage[] = [];
    pages.forEach((p, i) => {
        if (!p.url || !p.contentType.startsWith("image/")) return;
        const s = sizes[i] ?? { w: 3, h: 4 };
        if (s.w > s.h * 1.15) {
            subPages.push({ file: i, url: p.url, x0: 0, x1: 500, ar: s.w / 2 / s.h });
            subPages.push({ file: i, url: p.url, x0: 500, x1: 1000, ar: s.w / 2 / s.h });
        } else subPages.push({ file: i, url: p.url, x0: 0, x1: 1000, ar: s.w / s.h });
    });

    // Where a quote sits: which shown page, and its box.
    const place = (quote: unknown): { sp: number; box: Box } | null => {
        const hit = boxes.get(photoKey(quote));
        if (!hit) return null;
        const cx = (hit.box[1] + hit.box[3]) / 2;
        const sp = subPages.findIndex((s) => s.file === hit.page - 1 && cx >= s.x0 && cx < s.x1);
        return sp < 0 ? null : { sp, box: hit.box };
    };

    type Boxed = { sp: number; box: Box; node: (num: number) => ReactNode; key: string; after: Note[] };
    const boxed: Boxed[] = [];
    const front: Note[] = []; // part notes that come before any boxed line
    const tail: Note[] = []; // whole-answer notes
    const groups = asArray<AnyRecord>(fb.answer_vs_ideal);
    const groupExtras: Note[][] = groups.map(() => []);
    const groupLast: (Boxed | null)[] = groups.map(() => null);
    const keep = (gi: number, b: Boxed) => {
        const cur = groupLast[gi];
        if (!cur || b.sp > cur.sp || (b.sp === cur.sp && b.box[2] > cur.box[2])) groupLast[gi] = b;
    };

    groups.forEach((g, gi) => {
        if (asText(g.summary)) groupExtras[gi].push({ key: `s${gi}`, boxed: false, node: <Card title={<span className="text-sm font-semibold italic text-ev-text">{asText(g.group)}</span>}><GroupSummary text={g.summary} /></Card> });
        const covered = asArray<AnyRecord>(g.items).filter((it) => it.status === "covered").map((it) => asText(it.element)).filter(Boolean);
        if (covered.length) groupExtras[gi].push({ key: `c${gi}`, boxed: false, node: <Card tone="green" title={<span className="font-semibold text-ev-success">✓ Covered</span>}><ul className="list-disc pl-5 text-ev-text/90">{covered.map((c, i) => <li key={i}>{c}</li>)}</ul></Card> });
        asArray<AnyRecord>(g.items).forEach((it, ii) => {
            if (it.status === "covered") return;
            const lines = asArray<AnyRecord>(it.your_lines);
            if (lines.length === 0) {
                groupExtras[gi].push({ key: `m${gi}-${ii}`, boxed: false, node: <MissingNote item={it} top={top.has(it)} /> });
                return;
            }
            lines.forEach((l, li) => {
                const at = place(l.you_wrote);
                if (at) {
                    const b: Boxed = { ...at, key: `l${gi}-${ii}-${li}`, after: [], node: (n) => <LineNote line={l} item={it} num={n} top={top.has(it)} /> };
                    boxed.push(b);
                    keep(gi, b);
                } else groupExtras[gi].push({ key: `l${gi}-${ii}-${li}`, boxed: false, node: <LineNote line={l} item={it} top={top.has(it)} /> });
            });
        });
    });

    asArray<AnyRecord>(fb.fact_errors).forEach((f, i) => {
        const at = place(f.you_wrote);
        if (at) boxed.push({ ...at, key: `f${i}`, after: [], node: (n) => <FactNote f={f} num={n} /> });
        else tail.push({ key: `f${i}`, boxed: false, node: <FactNote f={f} /> });
    });
    asArray<AnyRecord>(fb.presentation).forEach((p, i) => {
        const at = place(p.you_wrote);
        if (at) boxed.push({ ...at, key: `p${i}`, after: [], node: (n) => <PresentationNote p={p} num={n} /> });
        else tail.push({ key: `p${i}`, boxed: false, node: <PresentationNote p={p} /> });
    });
    const ca = fb.current_affairs_feedback && typeof fb.current_affairs_feedback === "object" ? (fb.current_affairs_feedback as AnyRecord) : null;
    asArray<AnyRecord>(ca?.add).forEach((a, i) => {
        const at = place(quoteFromWhere(a.where));
        if (at) {
            boxed.push({ ...at, key: `a${i}`, after: [], node: (n) => <CaNote a={a} num={n} /> });
            return;
        }
        const gi = groupForWhere(asText(a.where), groups);
        (gi >= 0 ? groupExtras[gi] : tail).push({ key: `a${i}`, boxed: false, node: <CaNote a={a} /> });
    });
    const visual = fb.visual_feedback && typeof fb.visual_feedback === "object" ? (fb.visual_feedback as AnyRecord) : null;
    if (visual) {
        const drawing = place("__drawing__");
        const node = <VisualNotes v={visual} />;
        if (drawing) boxed.push({ ...drawing, key: "v", after: [], node: (n) => <div className="space-y-1"><Card num={n}><span className="text-ev-muted">Your diagram</span></Card>{node}</div> });
        else {
            const gi = groupForWhere(asText(asArray<AnyRecord>(visual.could_add)[0]?.where), groups);
            (gi >= 0 ? groupExtras[gi] : tail).push({ key: "v", boxed: false, node });
        }
    }

    // Number boxes in reading order.
    boxed.sort((a, b) => a.sp - b.sp || a.box[0] - b.box[0] || a.box[1] - b.box[1]);
    // Part notes go after the last boxed line of their part (or of an earlier part).
    let last: Boxed | null = null;
    groups.forEach((_, gi) => {
        const b: Boxed | null = groupLast[gi] ?? last;
        if (groupLast[gi]) last = groupLast[gi];
        (b ? b.after : front).push(...groupExtras[gi]);
    });

    // Slides: each shown page with about two boxes at a time, plus every note that goes with them.
    const PER_SLIDE = 2;
    type Slide = { sp: number; marks: { box: Box; num: number }[]; notes: Note[] };
    const slides: Slide[] = [];
    subPages.forEach((_, si) => {
        const mine = boxed.map((b, i) => ({ b, num: i + 1 })).filter((x) => x.b.sp === si);
        const lead = si === 0 ? front : [];
        if (mine.length === 0) {
            slides.push({ sp: si, marks: [], notes: lead });
            return;
        }
        for (let k = 0; k < mine.length; k += PER_SLIDE) {
            const chunk = mine.slice(k, k + PER_SLIDE);
            slides.push({
                sp: si,
                marks: chunk.map((x) => ({ box: x.b.box, num: x.num })),
                notes: [...(k === 0 ? lead : []), ...chunk.flatMap((x) => [{ key: x.b.key, boxed: true, node: x.b.node(x.num) }, ...x.b.after])],
            });
        }
    });

    return (
        <div className="space-y-4">
            {/* hidden loaders for page sizes */}
            {pages.map((p, i) =>
                p.url && !sizes[i] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={i} src={p.url} alt="" className="hidden" onLoad={(e) => {
                        const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                        setSizes((s) => ({ ...s, [i]: { w, h } }));
                    }} />
                ) : null,
            )}
            <Slides slides={slides} subPages={subPages} />
            {tail.length > 0 && (
                <div className="space-y-2 rounded-xl border border-ev-border p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-ev-muted">Notes on the whole answer</p>
                    {tail.map((n) => <div key={n.key}>{n.node}</div>)}
                </div>
            )}
        </div>
    );
}

function Slides({ slides, subPages }: { slides: { sp: number; marks: { box: Box; num: number }[]; notes: Note[] }[]; subPages: SubPage[] }) {
    const [active, setActive] = useState(0);
    const trackRef = useRef<HTMLDivElement>(null);
    const go = (i: number) => {
        const el = trackRef.current;
        if (!el) return;
        const next = Math.max(0, Math.min(slides.length - 1, i));
        el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
        setActive(next);
    };
    if (slides.length === 0) return null;
    const cur = slides[Math.min(active, slides.length - 1)];
    const ofPage = slides.filter((s) => s.sp === cur.sp);
    const label = `Page ${cur.sp + 1}${ofPage.length > 1 ? ` · ${ofPage.indexOf(cur) + 1} of ${ofPage.length}` : ""}`;
    const navBtn = "flex h-9 min-w-9 items-center justify-center rounded-full border border-ev-border bg-ev-surface px-3 text-sm font-semibold text-ev-text disabled:opacity-30";
    const nav = (
        <div className="flex items-center justify-between gap-2">
            <button type="button" className={navBtn} onClick={() => go(active - 1)} disabled={active === 0} aria-label="Previous">‹</button>
            <div className="flex flex-col items-center gap-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-ev-muted">{label}</span>
                <span className="flex flex-wrap justify-center gap-1">
                    {slides.map((s, i) => (
                        <button
                            key={i}
                            type="button"
                            aria-label={`Slide ${i + 1}`}
                            onClick={() => go(i)}
                            className={cn("h-2 rounded-full transition-all", i === active ? "w-5 bg-[#d0201a]" : "w-2 bg-ev-border", i > 0 && slides[i - 1].sp !== s.sp && "ml-2")}
                        />
                    ))}
                </span>
            </div>
            <button type="button" className={navBtn} onClick={() => go(active + 1)} disabled={active >= slides.length - 1} aria-label="Next">›</button>
        </div>
    );
    return (
        <div className="space-y-3">
            {nav}
            <div
                ref={trackRef}
                className="flex snap-x snap-mandatory items-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                onScroll={(e) => {
                    const el = e.currentTarget;
                    const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
                    if (i !== active) setActive(i);
                }}
            >
                {slides.map((s, i) => (
                    <div key={i} className="w-full shrink-0 snap-start px-0.5">
                        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(300px,400px)] md:gap-4">
                            <div className="overflow-hidden rounded-lg border border-ev-border">
                                <Slice sp={subPages[s.sp]} y0={0} y1={1000} marks={s.marks} />
                            </div>
                            <div className="space-y-2">
                                {s.notes.length ? s.notes.map((n) => <div key={n.key}>{n.node}</div>) : <p className="text-sm italic text-ev-muted">Nothing marked on this page.</p>}
                            </div>
                        </div>
                    </div>
                ))}
            </div>
            {nav}
        </div>
    );
}
