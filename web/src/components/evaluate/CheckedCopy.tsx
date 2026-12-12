"use client";

import { ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useDragControls } from "framer-motion";
import { cn } from "@/lib/utils";
import { idealFor } from "@/lib/blueprintLines";
import { AFTER_PREFIX, SPACE_PREFIX, insertKey, quoteFromWhere } from "@convex/evaluation/lineBoxes";
import { MarginNote, photoKey, usePhotoPages } from "@/components/evaluate/PhotoStrip";
import { FixOptions, GroupSummary, IdealLines, ItemTitle, NoteTags, RowInfo, hasLabels, idealTextFor, SeverityTag, VERDICT_STYLE, YouDrew } from "@/components/evaluate/EvaluationReport";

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
type Note = { key: string; boxed: boolean; node: ReactNode; num?: number; label?: string };
/** box: a solid red box on the student's words. after: "add here" just below a line. space: a dashed box on blank space. */
type MarkKind = "box" | "after" | "space";
type Mark = { box: Box; num: number; kind: MarkKind };

function Card({ num, title, tone = "red", children }: { num?: number; title?: ReactNode; tone?: "red" | "green" | "blue" | "plain"; children: ReactNode }) {
    // Notes read like margin comments: a coloured rule on the left, no card shadow.
    const border = tone === "red" ? "#d0201a" : tone === "green" ? "hsl(var(--success))" : tone === "blue" ? "hsl(var(--info))" : "transparent";
    return (
        <div className={cn("space-y-1.5 border-l-[3px] px-3 py-2.5 text-sm leading-relaxed", tone === "plain" ? "px-0" : "rounded-r-lg bg-ev-surface")} style={{ borderLeftColor: border }}>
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

function LineNote({ line, item, num, top, first, ideal }: { line: AnyRecord; item: AnyRecord; num?: number; top?: boolean; first?: boolean; ideal?: string }) {
    const evidence = asText(line.evidence);
    return (
        <Card
            num={num}
            title={
                asText(line.margin_note) ? <MarginNote>{line.margin_note}</MarginNote> : undefined
            }
        >
            <NoteTags severity={asText(item.severity)} top={top} status={asText(item.status)} verdict={asText(line.verdict)} evidence={evidence} />
            <p className="text-xs font-semibold text-ev-muted"><ItemTitle it={item} /></p>
            {first && <RowInfo it={item} ideal={ideal} />}
            {!num && asText(line.you_wrote) && <p className="italic text-ev-muted">“{line.you_wrote}”</p>}
            {asText(line.comment) && <p className="text-ev-text/90">{line.comment}</p>}
            <Fix text={line.fix} />
            <FixOptions options={line.options} />
        </Card>
    );
}

function MissingNote({ item, top, num, ideal }: { item: AnyRecord; top?: boolean; num?: number; ideal?: string }) {
    return (
        <Card
            num={num}
            title={
                <MarginNote>{num ? "Add here: " : "^ "}{asText(item.element)}</MarginNote>
            }
        >
            <NoteTags severity={asText(item.severity)} top={top} status={asText(item.status)} />
            {asText(item.ideal_line) && <p className="text-xs font-semibold text-ev-muted">{asText(item.ideal_line)}</p>}
            <RowInfo it={item} ideal={ideal} />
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
        <Card num={num} tone="green" title={<><MarginNote>{num ? "Add this here" : "Add this"}</MarginNote><Chip cls="bg-ev-plum/10 text-ev-plum">{asText(a.level) || "current affairs"}</Chip></>}>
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

function CouldAdd({ d }: { d: AnyRecord }) {
    return (
        <div className="space-y-0.5">
            <p>
                <span className="font-semibold text-ev-accent">Could add ({asText(d.visual) || "visual"}): </span>
                {asText(d.what)}
            </p>
            {asText(d.where) && <p className="text-ev-muted">Where: {d.where}</p>}
            {asText(d.why_it_helps) && <p className="text-ev-muted">Why it helps: {d.why_it_helps}</p>}
        </div>
    );
}

/** The diagram verdict: what the student drew (worked / could be better) and any visuals not placed on the page. */
function VisualNotes({ v, adds, num }: { v: AnyRecord; adds: AnyRecord[]; num?: number }) {
    const drew = v.you_drew && typeof v.you_drew === "object" ? (v.you_drew as AnyRecord) : null;
    return (
        <Card num={num} tone="blue" title={<><MarginNote>{num ? "Your diagram" : "Diagram"}</MarginNote>{asText(v.needed) && <Chip cls="bg-ev-info/10 text-ev-info">Needed: {v.needed}</Chip>}</>}>
            {drew && asText(drew.verdict) !== "none" && <YouDrew d={drew} />}
            {adds.map((d, i) => <CouldAdd key={i} d={d} />)}
        </Card>
    );
}

function CouldAddNote({ d, num }: { d: AnyRecord; num?: number }) {
    return (
        <Card num={num} tone="blue" title={<><MarginNote>Add a {asText(d.visual) || "visual"} here</MarginNote><Chip cls="bg-ev-info/10 text-ev-info">Diagram</Chip></>}>
            <CouldAdd d={d} />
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

/** The whole page with its marks. Pure CSS percentages, so it scales with the column. The active mark is bold; the rest fade. */
function PageImage({ sp, marks, active, drawn, onPick }: { sp: SubPage; marks: Mark[]; active: number | null; drawn: boolean; onPick?: (num: number) => void }) {
    const w = sp.x1 - sp.x0;
    const pct = (n: number) => `${n}%`;
    const X = (x: number) => ((x - sp.x0) / w) * 100;
    const Y = (y: number) => y / 10;
    return (
        // data-drawn: the first time a page is shown, the red marks are "drawn" on one by one (globals.css, ev-penmark).
        <div className="relative w-full overflow-hidden bg-white" data-drawn={drawn} style={{ aspectRatio: `${sp.ar}` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
                src={sp.url}
                alt=""
                draggable={false}
                className="absolute top-0 h-full max-w-none select-none"
                style={{ width: pct((1000 / w) * 100), left: pct((-sp.x0 / w) * 100) }}
            />
            {marks.map((m, mi) => {
                const [ymin, xmin, ymax, xmax] = m.box;
                const faded = active !== null && active !== m.num;
                const thick = active === m.num ? 3 : 2;
                const badge = (top: string) => (
                    <span
                        className="ev-penbadge pointer-events-none absolute flex h-[22px] w-[22px] items-center justify-center rounded-full bg-white/90 text-[12px] font-bold"
                        style={{ border: `2px solid ${RED}`, color: RED, left: `max(2px, calc(${pct(X(xmin))} - 26px))`, top, ["--n" as string]: mi }}
                    >
                        {m.num}
                    </span>
                );
                if (m.kind === "after") {
                    // "Add here" just below the named line or heading: a caret and a dashed line.
                    const y = Math.min(990, ymax + 6);
                    const right = Math.max(xmax, Math.min(sp.x1, xmin + (sp.x1 - sp.x0) * 0.35));
                    return (
                        <span key={m.num} aria-hidden className="ev-penmark transition-opacity" style={{ opacity: faded ? 0.4 : 1, ["--n" as string]: mi }}>
                            <span className="pointer-events-none absolute" style={{ left: pct(X(xmin)), width: pct(X(right) - X(xmin)), top: pct(Y(y)), borderTop: `${thick}px dashed ${RED}` }} />
                            <span className="pointer-events-none absolute -translate-x-1/2 text-[20px] font-bold leading-none" style={{ color: RED, left: pct(X(xmin) + 1.5), top: `calc(${pct(Y(y))} - 2px)` }}>
                                ^
                            </span>
                            {badge(`calc(${pct(Y(y))} - 11px)`)}
                        </span>
                    );
                }
                return (
                    <span key={m.num} aria-hidden className="ev-penmark transition-opacity" style={{ opacity: faded ? 0.4 : 1, ["--n" as string]: mi }}>
                        <span
                            className="pointer-events-none absolute rounded-[6px_9px_5px_8px]"
                            style={{
                                border: `${thick}px ${m.kind === "space" ? "dashed" : "solid"} ${RED}`,
                                left: pct(X(xmin) - 0.8),
                                top: pct(Y(ymin) - 0.6),
                                width: pct(X(xmax) - X(xmin) + 1.6),
                                height: pct(Y(ymax - ymin) + 1.2),
                            }}
                        />
                        {badge(pct(Y(ymin)))}
                    </span>
                );
            })}
            {/* Tap targets: a box (or an "add here" line with its badge) opens its note. At least 32px tall for fingers. */}
            {onPick &&
                marks.map((m) => {
                    const [ymin, xmin, ymax, xmax] = m.box;
                    const after = m.kind === "after";
                    const y0 = after ? Math.min(990, ymax + 6) : ymin;
                    const right = after ? Math.max(xmax, Math.min(sp.x1, xmin + (sp.x1 - sp.x0) * 0.35)) : xmax;
                    const h = after ? 0 : Y(ymax - ymin) + 1.2;
                    return (
                        <button
                            key={`t${m.num}`}
                            type="button"
                            data-mark={m.num}
                            aria-label={`Open note ${m.num}`}
                            onClick={() => onPick(m.num)}
                            className="absolute cursor-pointer rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d0201a]"
                            style={{
                                left: `max(0px, calc(${pct(X(xmin))} - 28px))`,
                                width: `calc(${pct(X(right) - X(xmin))} + 30px)`,
                                top: `calc(${pct(Y(y0) - (after ? 0 : 0.6))} - ${after ? 16 : 0}px)`,
                                height: `max(32px, ${pct(h)})`,
                                transform: !after && h < 3 ? "translateY(-25%)" : undefined,
                            }}
                        />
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

    const at = (key: string, kind: MarkKind): { sp: number; box: Box; kind: MarkKind } | null => {
        const hit = boxes.get(key);
        if (!hit) return null;
        const cx = (hit.box[1] + hit.box[3]) / 2;
        const sp = subPages.findIndex((s) => s.file === hit.page - 1 && cx >= s.x0 && cx < s.x1);
        return sp < 0 ? null : { sp, box: hit.box, kind };
    };
    // A line the student wrote: a solid box on the words.
    const place = (quote: unknown) => at(photoKey(quote), "box");
    // Something to add: a dashed mark below the named line, or a dashed box on blank space.
    const placeAdd = (what: unknown) => at(SPACE_PREFIX + insertKey(what), "space") ?? at(AFTER_PREFIX + insertKey(what), "after");

    // Every note belongs to a part of the answer. Within a part: the part card (the ideal + summary),
    // then what is covered, then the fixes. A marked note sits on the page of its mark.
    type Spot = { sp: number; box: Box; kind: MarkKind };
    type Entry = { key: string; spot: Spot | null; node: (num?: number) => ReactNode; label?: string };
    const groups = asArray<AnyRecord>(fb.answer_vs_ideal);
    const structure: AnyRecord = fb.examiner_expectation_blueprint?.ideal_logical_structure ?? {};
    const parts: Entry[][] = groups.map(() => []);
    const tail: Note[] = []; // whole-answer notes
    const loose: Entry[] = []; // marked notes with no part yet (fact check, presentation, …)

    groups.forEach((g, gi) => {
        const rows = idealFor(asText(g.group), structure);
        parts[gi].push({
            key: `s${gi}`,
            spot: null,
            node: () => (
                <Card tone="plain" title={<span className="text-[15px] font-semibold text-ev-text">{asText(g.group)}</span>}>
                    {asText(g.summary) && <GroupSummary text={g.summary} lead="In short:" />}
                    {!hasLabels(g) && <IdealLines group={asText(g.group)} structure={structure} />}
                </Card>
            ),
        });
        asArray<AnyRecord>(g.items).forEach((it, ii) => {
            const ideal = idealTextFor(it, rows);
            if (it.status === "covered") {
                if (!asText(it.element) && !asText(it.ideal_line)) return;
                parts[gi].push({
                    key: `c${gi}-${ii}`,
                    spot: null,
                    node: () => (
                        <Card tone="plain" title={<span className="font-medium text-ev-text/80"><span className="text-ev-success">✓</span> <ItemTitle it={it} /></span>}>
                            <RowInfo it={it} ideal={ideal} />
                        </Card>
                    ),
                });
                return;
            }
            const lines = asArray<AnyRecord>(it.your_lines);
            if (lines.length === 0) {
                parts[gi].push({ key: `m${gi}-${ii}`, label: `Add here: ${asText(it.element)}`, spot: placeAdd(it.element), node: (n) => <MissingNote item={it} top={top.has(it)} num={n} ideal={ideal} /> });
                return;
            }
            lines.forEach((l, li) => parts[gi].push({ key: `l${gi}-${ii}-${li}`, label: asText(l.margin_note) || asText(it.element), spot: place(l.you_wrote), node: (n) => <LineNote line={l} item={it} num={n} top={top.has(it)} first={li === 0} ideal={li === 0 ? ideal : undefined} /> }));
        });
    });

    asArray<AnyRecord>(fb.fact_errors).forEach((f, i) => {
        const spot = place(f.you_wrote);
        if (spot) loose.push({ key: `f${i}`, label: asText(f.margin_note) || "Wrong fact", spot, node: (n) => <FactNote f={f} num={n} /> });
        else tail.push({ key: `f${i}`, boxed: false, node: <FactNote f={f} /> });
    });
    asArray<AnyRecord>(fb.presentation).forEach((p, i) => {
        const spot = place(p.you_wrote);
        if (spot) loose.push({ key: `p${i}`, label: `Presentation: ${asText(p.comment)}`, spot, node: (n) => <PresentationNote p={p} num={n} /> });
        else tail.push({ key: `p${i}`, boxed: false, node: <PresentationNote p={p} /> });
    });
    const ca = fb.current_affairs_feedback && typeof fb.current_affairs_feedback === "object" ? (fb.current_affairs_feedback as AnyRecord) : null;
    asArray<AnyRecord>(ca?.add).forEach((a, i) => {
        const spot = placeAdd(a.development) ?? place(quoteFromWhere(a.where));
        const gi = groupForWhere(asText(a.where), groups);
        const e: Entry = { key: `a${i}`, label: `Add this here: ${asText(a.development)}`, spot, node: (n) => <CaNote a={a} num={n} /> };
        if (gi >= 0) parts[gi].push(e);
        else if (spot) loose.push(e);
        else tail.push({ key: e.key, boxed: false, node: e.node() });
    });
    const visual = fb.visual_feedback && typeof fb.visual_feedback === "object" ? (fb.visual_feedback as AnyRecord) : null;
    if (visual) {
        const unplaced: AnyRecord[] = [];
        asArray<AnyRecord>(visual.could_add).forEach((d, i) => {
            const spot = placeAdd(d.what);
            if (!spot) return unplaced.push(d);
            const gi = groupForWhere(asText(d.where), groups);
            const e: Entry = { key: `d${i}`, label: `Add a ${asText(d.visual) || "visual"} here`, spot, node: (n) => <CouldAddNote d={d} num={n} /> };
            (gi >= 0 ? parts[gi] : loose).push(e);
        });
        const drew = visual.you_drew && typeof visual.you_drew === "object" && asText(visual.you_drew.verdict) !== "none";
        const drawing = place("__drawing__");
        if (drawing) loose.push({ key: "v", label: "Your diagram", spot: drawing, node: (n) => <VisualNotes v={visual} adds={unplaced} num={n} /> });
        else if (drew || unplaced.length || asText(visual.needed)) {
            const gi = groupForWhere(asText(unplaced[0]?.where), groups);
            const node = <VisualNotes v={visual} adds={unplaced} />;
            if (gi >= 0) parts[gi].push({ key: "v", spot: null, node: () => node });
            else tail.push({ key: "v", boxed: false, node });
        }
    }

    // Reading position of a mark ("add here" marks sit just below their line).
    const pos = (s: Spot) => s.sp * 10000 + (s.kind === "after" ? s.box[2] : s.box[0]);
    // A loose marked note joins the part whose marks come just before it on the page.
    for (const e of loose) {
        let best = 0;
        let bestPos = -1;
        parts.forEach((list, gi) =>
            list.forEach((x) => {
                if (x.spot && pos(x.spot) <= pos(e.spot!) && pos(x.spot) > bestPos) {
                    bestPos = pos(x.spot);
                    best = gi;
                }
            }),
        );
        if (parts.length) parts[best].push(e);
        else tail.push({ key: e.key, boxed: false, node: e.node() });
    }
    // Inside a part, fixes on the page come in reading order after the part card and Covered.
    parts.forEach((list) => {
        const head = list.filter((x) => x.key.startsWith("s"));
        const rest = list.filter((x) => !head.includes(x));
        const marked = rest.filter((x) => x.spot).sort((a, b) => pos(a.spot!) - pos(b.spot!));
        // Unmarked fixes keep their place next to the marked fix that came before them.
        const ordered: Entry[] = [];
        let mi = 0;
        for (const x of rest) {
            if (x.spot) ordered.push(marked[mi++]);
            else ordered.push(x);
        }
        list.splice(0, list.length, ...head, ...ordered);
    });

    // Page of each entry: its mark's page, else the page of the entry before it (the first part starts on page 1).
    const perPage: Entry[][] = subPages.map(() => []);
    let page = 0;
    parts.forEach((list) => {
        const firstMarked = list.find((x) => x.spot);
        if (firstMarked) page = firstMarked.spot!.sp;
        for (const x of list) {
            if (x.spot) page = x.spot.sp;
            if (perPage[page]) perPage[page].push(x);
        }
    });
    if (subPages.length === 0) parts.flat().forEach((x) => tail.push({ key: x.key, boxed: false, node: x.node() }));

    // Number marks in the order the notes are read, page by page. A page with many marks
    // repeats as several slides, PER_SLIDE marks each; part cards travel with the next mark.
    const PER_SLIDE = 2;
    let num = 0;
    const slides: Slide[] = [];
    perPage.forEach((list, si) => {
        let cur: Slide = { sp: si, marks: [], notes: [] };
        for (const x of list) {
            if (x.spot && cur.marks.length >= PER_SLIDE) {
                // Unmarked notes since the last mark (a part card, Covered) move with this mark.
                let cut = cur.notes.length;
                while (cut > 0 && !cur.notes[cut - 1].num) cut--;
                const carry = cur.notes.splice(cut);
                slides.push(cur);
                cur = { sp: si, marks: [], notes: carry };
            }
            if (!x.spot) {
                cur.notes.push({ key: x.key, boxed: false, node: x.node() });
                continue;
            }
            num += 1;
            cur.marks.push({ box: x.spot.box, num, kind: x.spot.kind });
            cur.notes.push({ key: x.key, boxed: true, num, label: x.label, node: x.node(num) });
        }
        slides.push(cur);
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
                    <p className="text-sm font-semibold text-ev-muted">Other notes (not placed on a page)</p>
                    {tail.map((n) => <div key={n.key}>{n.node}</div>)}
                </div>
            )}
        </div>
    );
}

type Slide = { sp: number; marks: Mark[]; notes: Note[] };

/** Phone (below the md breakpoint): notes open in a bottom drawer instead of sitting under the page. */
const PHONE_QUERY = "(max-width: 767px)";
function useIsPhone(): boolean {
    return useSyncExternalStore(
        (cb) => {
            const mq = window.matchMedia(PHONE_QUERY);
            mq.addEventListener("change", cb);
            return () => mq.removeEventListener("change", cb);
        },
        () => window.matchMedia(PHONE_QUERY).matches,
        () => false,
    );
}

/** Notes for one page, in a column as tall as the page (laptop) that scrolls and snaps note by note. */
function NotesColumn({ notes, onActive, jump }: { notes: Note[]; onActive: (num: number | null) => void; jump: { num: number; at: number } | null }) {
    const ref = useRef<HTMLDivElement>(null);
    const lastRef = useRef<number | null>(null);
    // Clicking a box on the page scrolls its note to the top of the column.
    useEffect(() => {
        const el = ref.current;
        if (!el || !jump) return;
        const target = el.querySelector<HTMLElement>(`[data-num="${jump.num}"]`);
        if (target) el.scrollTo({ top: target.offsetTop - el.offsetTop, behavior: "smooth" });
    }, [jump]);
    const onScroll = () => {
        const el = ref.current;
        if (!el) return;
        const topY = el.getBoundingClientRect().top + 8;
        let current: number | null = null;
        for (const child of Array.from(el.children) as HTMLElement[]) {
            const r = child.getBoundingClientRect();
            const n = child.dataset.num ? Number(child.dataset.num) : null;
            if (r.bottom > topY) {
                current = n ?? lastRef.current;
                break;
            }
            if (n) lastRef.current = n;
        }
        onActive(el.scrollTop < 4 && !notes[0]?.num ? null : current);
    };
    return (
        <div className="relative min-h-0">
            <div
                ref={ref}
                onScroll={onScroll}
                className="max-h-[70vh] snap-y snap-proximity space-y-2 overflow-y-auto overscroll-contain pr-1 md:absolute md:inset-0 md:max-h-none"
            >
                {notes.length ? (
                    notes.map((n) => (
                        <div key={n.key} data-num={n.num ?? ""} className="snap-start" onMouseEnter={() => n.num && onActive(n.num)}>
                            {n.node}
                        </div>
                    ))
                ) : (
                    <p className="text-sm italic text-ev-muted">Nothing marked on this page.</p>
                )}
                <div className="h-6" aria-hidden />
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-8 bg-gradient-to-t from-ev-surface to-transparent md:block" aria-hidden />
        </div>
    );
}

/** Phone: the page's notes in the same order, but a boxed note is one tappable line; its full text opens in the drawer.
    Notes with no box (the part card, Covered) stay in full here. */
function PhoneNotes({ notes, open, onOpen }: { notes: Note[]; open: number | null; onOpen: (num: number) => void }) {
    if (notes.length === 0) return <p className="text-sm italic text-ev-muted">Nothing marked on this page.</p>;
    return (
        <div className="space-y-2">
            {notes.some((n) => n.num) && <p className="text-xs text-ev-muted">Tap a red box on the page, or a note below, to read it.</p>}
            {notes.map((n) =>
                n.num ? (
                    <button
                        key={n.key}
                        type="button"
                        onClick={() => onOpen(n.num!)}
                        aria-expanded={open === n.num}
                        className={cn(
                            "flex w-full items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors active:scale-[0.99]",
                            open === n.num ? "border-[#d0201a]/40 bg-[#d0201a]/[0.05]" : "border-ev-border bg-ev-surface",
                        )}
                    >
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold" style={{ borderColor: RED, color: RED }}>
                            {n.num}
                        </span>
                        <span className="min-w-0 flex-1 text-ev-text">{n.label || `Note ${n.num}`}</span>
                        <span aria-hidden className="text-ev-muted">›</span>
                    </button>
                ) : (
                    <div key={n.key}>{n.node}</div>
                ),
            )}
        </div>
    );
}

/** Bottom drawer for one note. No backdrop, so the page above stays tappable: tap box 2 and the drawer shows note 2. */
function NoteSheet({ note, total, onClose, onStep }: { note: Note | null; total: number; onClose: () => void; onStep: (d: -1 | 1) => void }) {
    const drag = useDragControls();
    useEffect(() => {
        if (!note) return;
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [note, onClose]);
    if (typeof document === "undefined") return null;
    const stepBtn = "flex h-9 w-9 items-center justify-center rounded-full border border-ev-border bg-ev-surface text-base font-semibold text-ev-text disabled:text-ev-muted/40";
    return createPortal(
        <AnimatePresence>
            {note && (
                <motion.div
                    key="sheet"
                    role="dialog"
                    aria-label={`Note ${note.num} of ${total}`}
                    initial={{ y: "100%" }}
                    animate={{ y: 0 }}
                    exit={{ y: "100%" }}
                    transition={{ type: "spring", stiffness: 420, damping: 38 }}
                    drag="y"
                    dragControls={drag}
                    dragListener={false}
                    dragConstraints={{ top: 0, bottom: 0 }}
                    dragElastic={{ top: 0, bottom: 0.6 }}
                    onDragEnd={(_, info) => (info.offset.y > 80 || info.velocity.y > 500) && onClose()}
                    className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl border-t border-ev-border bg-ev-surface shadow-[0_-8px_30px_rgba(0,0,0,0.12)] md:hidden"
                    style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
                >
                    {/* Drag the top bar down to close; the note text below scrolls normally. */}
                    <div className="touch-none" onPointerDown={(e) => drag.start(e)}>
                    <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-ev-border" aria-hidden />
                    <div className="flex items-center gap-2 px-4 pb-1 pt-2">
                        <button type="button" className={stepBtn} onClick={() => onStep(-1)} disabled={note.num === 1} aria-label="Previous note">‹</button>
                        <span className="flex-1 text-center text-xs font-semibold text-ev-muted">
                            Note {note.num} of {total}
                        </span>
                        <button type="button" className={stepBtn} onClick={() => onStep(1)} disabled={note.num === total} aria-label="Next note">›</button>
                        <button type="button" className={cn(stepBtn, "ml-1")} onClick={onClose} aria-label="Close note">✕</button>
                    </div>
                    </div>
                    <motion.div
                        key={note.key}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18 }}
                        className="max-h-[48vh] overflow-y-auto overscroll-contain px-4 pb-4"
                    >
                        {note.node}
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>,
        document.body,
    );
}

function Slides({ slides, subPages }: { slides: Slide[]; subPages: SubPage[] }) {
    const phone = useIsPhone();
    const [active, setActive] = useState(0);
    const [focus, setFocus] = useState<number | null>(null);
    const [jump, setJump] = useState<{ num: number; at: number } | null>(null);
    // Phone: the note open in the bottom drawer.
    const [open, setOpen] = useState<number | null>(null);
    // Slides already shown keep their marks; a new one draws them once.
    const [seen, setSeen] = useState<Set<number>>(() => new Set([0]));
    const show = (i: number) => {
        setActive(i);
        setSeen((prev) => (prev.has(i) ? prev : new Set(prev).add(i)));
    };
    const trackRef = useRef<HTMLDivElement>(null);
    const go = (i: number, keepOpen = false) => {
        const el = trackRef.current;
        if (!el) return;
        const next = Math.max(0, Math.min(slides.length - 1, i));
        el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
        show(next);
        setFocus(null);
        if (!keepOpen) setOpen(null);
    };
    const numbered = slides.flatMap((x) => x.notes.filter((n) => n.num));
    const openNote = open ? numbered.find((n) => n.num === open) ?? null : null;
    const slideOf = (num: number) => slides.findIndex((x) => x.marks.some((m) => m.num === num));
    // Keep the open note's box in view above the drawer (top third of the screen).
    useEffect(() => {
        if (!open) return;
        const t = window.setTimeout(() => {
            const el = trackRef.current?.children[slideOf(open)]?.querySelector<HTMLElement>(`[data-mark="${open}"]`);
            if (!el) return;
            const r = el.getBoundingClientRect();
            const room = window.innerHeight * 0.45;
            if (r.top < 64 || r.bottom > room) window.scrollBy({ top: r.top - Math.min(140, room / 3), behavior: "smooth" });
        }, 350);
        return () => window.clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);
    const openAt = (num: number) => {
        const si = slideOf(num);
        if (si >= 0 && si !== active) go(si, true);
        setOpen(num);
    };
    if (slides.length === 0) return null;
    const cur = slides[Math.min(active, slides.length - 1)];
    const ofPage = slides.filter((x) => x.sp === cur.sp);
    const pageCount = new Set(slides.map((x) => x.sp)).size;
    const label = `Page ${cur.sp + 1} of ${pageCount}${ofPage.length > 1 ? ` · ${ofPage.indexOf(cur) + 1} of ${ofPage.length}` : ""}`;
    // Same bordered button both sides; a disabled side only greys its arrow.
    const navBtn = "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-ev-border bg-ev-surface text-base font-semibold text-ev-text transition-colors hover:bg-ev-subtle disabled:cursor-default disabled:text-ev-muted/50 disabled:hover:bg-ev-surface";
    const nav = (
        <div className="flex items-center justify-center gap-3">
            <button type="button" className={navBtn} onClick={() => go(active - 1)} disabled={active === 0} aria-label="Previous">‹</button>
            <div className="flex flex-col items-center gap-1">
                <span className="text-xs font-semibold text-ev-muted">{label}</span>
                <span className="flex flex-wrap justify-center gap-1">
                    {slides.map((x, i) => (
                        <button
                            key={i}
                            type="button"
                            aria-label={`Slide ${i + 1}, page ${x.sp + 1}`}
                            onClick={() => go(i)}
                            className={cn("h-2 rounded-full transition-all", i === active ? "w-5 bg-[#d0201a]" : "w-2 bg-ev-border", i > 0 && slides[i - 1].sp !== x.sp && "ml-2")}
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
                    if (i !== active) {
                        show(i);
                        setFocus(null);
                        // A swipe to another slide closes a note that isn't on it.
                        if (open && !slides[i]?.marks.some((m) => m.num === open)) setOpen(null);
                    }
                }}
            >
                {slides.map((s, i) => (
                    <div key={i} className="w-full shrink-0 snap-start px-0.5">
                        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(300px,400px)] md:gap-4">
                            <div className="self-start overflow-hidden rounded-lg border border-ev-border">
                                <PageImage
                                    sp={subPages[s.sp]}
                                    marks={s.marks}
                                    active={i === active ? (phone ? open : focus) : null}
                                    drawn={seen.has(i)}
                                    onPick={(num) => {
                                        if (phone) return openAt(num);
                                        setFocus(num);
                                        setJump({ num, at: Date.now() });
                                    }}
                                />
                            </div>
                            {phone ? (
                                <PhoneNotes notes={s.notes} open={open} onOpen={openAt} />
                            ) : (
                                <NotesColumn notes={s.notes} onActive={(n) => i === active && setFocus(n)} jump={i === active ? jump : null} />
                            )}
                        </div>
                    </div>
                ))}
            </div>
            {nav}
            {/* Room so the last notes aren't hidden under the drawer. */}
            {phone && open && <div className="h-[50vh]" aria-hidden />}
            <NoteSheet
                note={phone ? openNote : null}
                total={numbered.length}
                onClose={() => setOpen(null)}
                onStep={(d) => open && openAt(Math.max(1, Math.min(numbered.length, open + d)))}
            />
        </div>
    );
}
