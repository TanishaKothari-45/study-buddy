"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, X } from "lucide-react";

const RUNNING_TITLE = "Evaluating… · Study Buddy";
const READY_TITLE = "Report ready · Study Buddy";

/**
 * Students often switch apps during the 1–3 minute wait. While it runs the
 * tab title says so; if the report finishes while they are away, the title
 * changes to "Report ready" and a small card slides up when they come back.
 */
export function ReportReadyNotice({
    running,
    completed,
    scoreText,
    onOpen,
}: {
    running: boolean;
    completed: boolean;
    scoreText?: string | null;
    onOpen: () => void;
}) {
    const baseTitle = useRef<string | null>(null);
    const wasRunning = useRef(false);
    const waitingForReturn = useRef(false);
    const [show, setShow] = useState(false);

    useEffect(() => {
        if (baseTitle.current === null) baseTitle.current = document.title;
        return () => {
            if (baseTitle.current !== null) document.title = baseTitle.current;
        };
    }, []);

    useEffect(() => {
        const base = baseTitle.current ?? document.title;
        if (running) {
            wasRunning.current = true;
            document.title = RUNNING_TITLE;
            return;
        }
        if (wasRunning.current && completed && document.hidden) {
            document.title = READY_TITLE;
            waitingForReturn.current = true;
        } else {
            document.title = base;
        }
        wasRunning.current = false;
    }, [running, completed]);

    useEffect(() => {
        const onVisible = () => {
            if (document.hidden || !waitingForReturn.current) return;
            waitingForReturn.current = false;
            document.title = baseTitle.current ?? document.title;
            setShow(true);
        };
        document.addEventListener("visibilitychange", onVisible);
        return () => document.removeEventListener("visibilitychange", onVisible);
    }, []);

    useEffect(() => {
        if (!show) return;
        const t = setTimeout(() => setShow(false), 8000);
        return () => clearTimeout(t);
    }, [show]);

    return (
        <AnimatePresence>
            {show && (
                <motion.div
                    role="status"
                    initial={{ opacity: 0, y: 24 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 16 }}
                    transition={{ type: "spring", stiffness: 380, damping: 26 }}
                    className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-sm"
                >
                    <div className="flex items-center gap-3 rounded-2xl border border-ev-border border-l-4 border-l-ev-success bg-ev-surface p-3 shadow-lg">
                        <button
                            type="button"
                            onClick={() => {
                                setShow(false);
                                onOpen();
                            }}
                            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left"
                        >
                            <CheckCircle2 className="h-5 w-5 shrink-0 text-ev-success" />
                            <span className="min-w-0">
                                <span className="block text-sm font-semibold text-ev-text">Your report is ready</span>
                                <span className="block text-xs text-ev-muted">
                                    {scoreText ? `Likely ${scoreText}. Tap to see it.` : "Tap to see it."}
                                </span>
                            </span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setShow(false)}
                            aria-label="Dismiss"
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ev-muted hover:bg-ev-subtle"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}
