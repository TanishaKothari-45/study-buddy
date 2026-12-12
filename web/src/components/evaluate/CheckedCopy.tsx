"use client";

import { ReactNode, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { idealFor } from "@/lib/blueprintLines";
import { AFTER_PREFIX, SPACE_PREFIX, insertKey, quoteFromWhere } from "@convex/evaluation/lineBoxes";
import { MarginNote, photoKey, usePhotoPages } from "@/components/evaluate/PhotoStrip";
import { FixOptions, GroupSummary, IdealLines, ItemTitle, RowInfo, hasLabels, idealTextFor, SeverityTag, VERDICT_STYLE, YouDrew } from "@/components/evaluate/EvaluationReport";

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
type Note = { key: string; boxed: boolean; node: ReactNode; num?: number };
/** box: a solid red box on the student's words. after: "add here" just below a line. space: a dashed box on blank space. */
type MarkKind = "box" | "after" | "space";
type Mark = { box: Box; num: number; kind: MarkKind };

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

function LineNote({ line, item, num, top, first, ideal }: { line: AnyRecord; item: AnyRecord; num?: number; top?: boolean; first?: boolean; ideal?: string }) {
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
                <>
                    <MarginNote>{num ? "Add here" : "^"} {item.status === "missing" ? "Missing" : "Weak"}: {asText(item.element)}</MarginNote>
                    <SeverityTag severity={asText(item.severity)} />
                    {top && <TopFix />}
                    <StatusChip status={item.status} />
                </>
            }
        >
            {asText(item.ideal_line) && <p className="text-xs font-semibold text-ev-muted"><ItemTitle it={item} /></p>}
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
function PageImage({ sp, marks, active, drawn }: { sp: SubPage; marks: Mark[]; active: number | null; drawn: boolean }) {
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
    type Entry = { key: string; spot: Spot | null; node: (num?: number) => ReactNode };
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
                <Card title={<span className="text-sm font-semibold italic text-ev-text">{asText(g.group)}</span>}>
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
                        <Card tone="green" title={<span className="font-semibold text-ev-success">✓ <ItemTitle it={it} /></span>}>
                            <RowInfo it={it} ideal={ideal} />
                        </Card>
                    ),
                });
                return;
            }
            const lines = asArray<AnyRecord>(it.your_lines);
            if (lines.length === 0) {
                parts[gi].push({ key: `m${gi}-${ii}`, spot: placeAdd(it.element), node: (n) => <MissingNote item={it} top={top.has(it)} num={n} ideal={ideal} /> });
                return;
            }
            lines.forEach((l, li) => parts[gi].push({ key: `l${gi}-${ii}-${li}`, spot: place(l.you_wrote), node: (n) => <LineNote line={l} item={it} num={n} top={top.has(it)} first={li === 0} ideal={li === 0 ? ideal : undefined} /> }));
        });
    });

    asArray<AnyRecord>(fb.fact_errors).forEach((f, i) => {
        const spot = place(f.you_wrote);
        if (spot) loose.push({ key: `f${i}`, spot, node: (n) => <FactNote f={f} num={n} /> });
        else tail.push({ key: `f${i}`, boxed: false, node: <FactNote f={f} /> });
    });
    asArray<AnyRecord>(fb.presentation).forEach((p, i) => {
        const spot = place(p.you_wrote);
        if (spot) loose.push({ key: `p${i}`, spot, node: (n) => <PresentationNote p={p} num={n} /> });
        else tail.push({ key: `p${i}`, boxed: false, node: <PresentationNote p={p} /> });
    });
    const ca = fb.current_affairs_feedback && typeof fb.current_affairs_feedback === "object" ? (fb.current_affairs_feedback as AnyRecord) : null;
    asArray<AnyRecord>(ca?.add).forEach((a, i) => {
        const spot = placeAdd(a.development) ?? place(quoteFromWhere(a.where));
        const gi = groupForWhere(asText(a.where), groups);
        const e: Entry = { key: `a${i}`, spot, node: (n) => <CaNote a={a} num={n} /> };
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
            const e: Entry = { key: `d${i}`, spot, node: (n) => <CouldAddNote d={d} num={n} /> };
            (gi >= 0 ? parts[gi] : loose).push(e);
        });
        const drew = visual.you_drew && typeof visual.you_drew === "object" && asText(visual.you_drew.verdict) !== "none";
        const drawing = place("__drawing__");
        if (drawing) loose.push({ key: "v", spot: drawing, node: (n) => <VisualNotes v={visual} adds={unplaced} num={n} /> });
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
            cur.notes.push({ key: x.key, boxed: true, num, node: x.node(num) });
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
                    <p className="text-xs font-semibold uppercase tracking-wide text-ev-muted">Other notes (not placed on a page)</p>
                    {tail.map((n) => <div key={n.key}>{n.node}</div>)}
                </div>
            )}
        </div>
    );
}

type Slide = { sp: number; marks: Mark[]; notes: Note[] };

/** Notes for one page, in a column as tall as the page (laptop) that scrolls and snaps note by note. */
function NotesColumn({ notes, onActive }: { notes: Note[]; onActive: (num: number | null) => void }) {
    const ref = useRef<HTMLDivElement>(null);
    const lastRef = useRef<number | null>(null);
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

function Slides({ slides, subPages }: { slides: Slide[]; subPages: SubPage[] }) {
    const [active, setActive] = useState(0);
    const [focus, setFocus] = useState<number | null>(null);
    // Slides already shown keep their marks; a new one draws them once.
    const [seen, setSeen] = useState<Set<number>>(() => new Set([0]));
    const show = (i: number) => {
        setActive(i);
        setSeen((prev) => (prev.has(i) ? prev : new Set(prev).add(i)));
    };
    const trackRef = useRef<HTMLDivElement>(null);
    const go = (i: number) => {
        const el = trackRef.current;
        if (!el) return;
        const next = Math.max(0, Math.min(slides.length - 1, i));
        el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
        show(next);
        setFocus(null);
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
                <span className="text-xs font-semibold uppercase tracking-wide text-ev-muted">{label}</span>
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
                    }
                }}
            >
                {slides.map((s, i) => (
                    <div key={i} className="w-full shrink-0 snap-start px-0.5">
                        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(300px,400px)] md:gap-4">
                            <div className="self-start overflow-hidden rounded-lg border border-ev-border">
                                <PageImage sp={subPages[s.sp]} marks={s.marks} active={i === active ? focus : null} drawn={seen.has(i)} />
                            </div>
                            <NotesColumn notes={s.notes} onActive={(n) => i === active && setFocus(n)} />
                        </div>
                    </div>
                ))}
            </div>
            {nav}
        </div>
    );
}
