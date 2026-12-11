"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { Caveat } from "next/font/google";
import { cn } from "@/lib/utils";

/* "Checked copy" strips: the student's own line, cropped from their photo, with a
   red box on the words and the teacher's margin note in red handwriting.
   Boxes come from convex/locateLines.ts as [ymin, xmin, ymax, xmax] on a 0-1000
   grid of each page. A line without a box falls back to the typed quote. */

const hand = Caveat({ subsets: ["latin"], weight: ["600"] });

type Box = [number, number, number, number];
type Page = { url: string | null; contentType: string };
type Ctx = { pages: Page[]; boxes: Map<string, { page: number; box: Box }> };

const PhotoCtx = createContext<Ctx>({ pages: [], boxes: new Map() });

const keyOf = (q: unknown) => (typeof q === "string" ? q.replace(/\s+/g, " ").trim() : "");

export function PhotoStripProvider({
    files,
    lineBoxes,
    children,
}: {
    files?: { url: string | null; contentType: string }[] | null;
    lineBoxes?: { quote: string; page: number; box: number[] }[] | null;
    children: React.ReactNode;
}) {
    const value = useMemo<Ctx>(() => {
        const boxes = new Map<string, { page: number; box: Box }>();
        for (const b of lineBoxes ?? []) if (b.box.length === 4) boxes.set(keyOf(b.quote), { page: b.page, box: b.box as Box });
        return { pages: files ?? [], boxes };
    }, [files, lineBoxes]);
    return <PhotoCtx.Provider value={value}>{children}</PhotoCtx.Provider>;
}

/** All pages and boxes, for the whole-page checked copy. */
export function usePhotoPages() {
    return useContext(PhotoCtx);
}

export { keyOf as photoKey };

// Dashboard view shows the typed "You wrote" quotes; the photo with red boxes lives in Page view.
// Set to true to bring the cropped strips back into the dashboard cards.
const STRIPS_IN_DASHBOARD = false;

/** The photo strip for a quote, or null when this line wasn't placed on the photo (or strips are off). */
export function usePhotoBox(quote: unknown) {
    const { pages, boxes } = useContext(PhotoCtx);
    if (!STRIPS_IN_DASHBOARD) return null;
    const hit = boxes.get(keyOf(quote));
    const page = hit ? pages[hit.page - 1] : undefined;
    if (!hit || !page?.url || !page.contentType.startsWith("image/")) return null;
    return { url: page.url, box: hit.box };
}

/** Margin note in red "teacher's pen" handwriting. */
export function MarginNote({ children, className }: { children: React.ReactNode; className?: string }) {
    return <span className={cn(hand.className, "text-[22px] leading-[1.1] text-[#d0201a] dark:text-[#ff6b5e]", className)}>{children}</span>;
}

/**
 * A strip of the page around the box. Tap to see more of the page around it.
 * Crop maths: the strip shows the region [cy0..cy1] x [cx0..cx1] (0-1000 units).
 */
export function PhotoStrip({ url, box, alt }: { url: string; box: Box; alt: string }) {
    const [ratio, setRatio] = useState<number | null>(null); // natural width / height
    const [open, setOpen] = useState(false);
    const [ymin, xmin, ymax, xmax] = box;
    const h = ymax - ymin;
    // Vertical context: half a line normally, about two lines when opened.
    const padY = open ? Math.max(90, h * 1.6) : Math.max(18, h * 0.45);
    // Horizontal: a little either side, but never narrower than ~45% of the page,
    // so handwriting stays readable on a phone without being cut too tight.
    const minW = open ? 1000 : 450;
    let cx0 = xmin - 40;
    let cx1 = xmax + 40;
    if (cx1 - cx0 < minW) {
        const mid = (xmin + xmax) / 2;
        cx0 = mid - minW / 2;
        cx1 = mid + minW / 2;
    }
    if (cx0 < 0) [cx0, cx1] = [0, cx1 - cx0];
    if (cx1 > 1000) [cx0, cx1] = [Math.max(0, cx0 - (cx1 - 1000)), 1000];
    const cy0 = Math.max(0, ymin - padY);
    const cy1 = Math.min(1000, ymax + padY);
    const cw = cx1 - cx0;
    const ch = cy1 - cy0;
    const pct = (n: number) => `${n}%`;

    return (
        <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-label={open ? "Show less of the page" : "Show more of the page"}
            className="relative block w-full overflow-hidden rounded-lg border border-ev-border bg-white transition-[aspect-ratio] duration-300"
            style={{ aspectRatio: ratio ? `${cw * ratio} / ${ch}` : `${cw * 0.75} / ${ch}` }}
        >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
                src={url}
                alt={alt}
                onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
                className="absolute max-w-none select-none"
                style={{
                    width: pct((1000 / cw) * 100),
                    height: pct((1000 / ch) * 100),
                    left: pct((-cx0 / cw) * 100),
                    top: pct((-cy0 / ch) * 100),
                }}
                draggable={false}
            />
            <span
                aria-hidden
                className="pointer-events-none absolute rounded-[6px_9px_5px_8px]"
                style={{
                    // Inline so the global border colour can't override the red pen.
                    border: "2px solid #d0201a",
                    left: pct(((xmin - cx0) / cw) * 100 - 0.8),
                    top: pct(((ymin - cy0) / ch) * 100 - 3),
                    width: pct(((xmax - xmin) / cw) * 100 + 1.6),
                    height: pct(((ymax - ymin) / ch) * 100 + 6),
                }}
            />
        </button>
    );
}
