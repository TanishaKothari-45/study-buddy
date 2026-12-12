"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, ArrowUp, Camera, FileText, Loader2, UploadCloud, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { AnswerSheetArt } from "@/components/art/Illustrations";
import { prepareImageForUpload } from "@/lib/imageCompression";
import { pdfToImages } from "@/lib/pdfToImages";

export const ACCEPTED_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 10;

function formatSize(bytes: number) {
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Image thumbnail that frees its object URL when it goes away. */
function Thumb({ file }: { file: File }) {
    const url = useMemo(() => (file.type.startsWith("image/") ? URL.createObjectURL(file) : null), [file]);
    useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
    if (!url) return <FileText className="h-6 w-6 text-ev-accent" />;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className="h-full w-full object-cover" />;
}

const iconButton =
    "flex h-9 w-9 items-center justify-center rounded-full text-ev-muted transition-colors active:scale-95 disabled:opacity-30";

export function AnswerDropzone({
    files,
    onChange,
    onReject,
    disabled,
    maxFiles = MAX_FILES,
    maxFileBytes = MAX_FILE_BYTES,
}: {
    files: File[];
    onChange: (files: File[]) => void;
    onReject: (message: string) => void;
    disabled?: boolean;
    maxFiles?: number;
    maxFileBytes?: number;
}) {
    const pickerRef = useRef<HTMLInputElement>(null);
    const cameraRef = useRef<HTMLInputElement>(null);
    const [dragging, setDragging] = useState(false);
    const [preparing, setPreparing] = useState(0);
    const dragDepth = useRef(0);
    // The latest list, so photos added while others are still compressing aren't lost.
    const filesRef = useRef(files);
    filesRef.current = files;

    const addFiles = async (incoming: FileList | File[]) => {
        const list = Array.from(incoming);
        setPreparing((n) => n + list.length);
        const accepted: File[] = [];
        for (const original of list) {
            try {
                const isImage = original.type.startsWith("image/") || /\.(heic|heif)$/i.test(original.name);
                if (!isImage && original.type !== "application/pdf") {
                    onReject(`${original.name} isn't a photo or PDF.`);
                    continue;
                }
                // A PDF becomes one photo per page, so the report can show the student's
                // own lines. If that fails, the PDF is uploaded as it is (typed quotes only).
                let prepared: File[] = [original];
                if (isImage) {
                    prepared = [await prepareImageForUpload(original)];
                } else {
                    try {
                        const pages = await pdfToImages(original, maxFiles);
                        if (pages.length > 0) prepared = pages;
                    } catch (err) {
                        console.warn(`Couldn't turn ${original.name} into page images; uploading the PDF`, err);
                    }
                }
                for (const f of prepared) {
                    if (!ACCEPTED_TYPES.includes(f.type)) {
                        onReject(`${original.name} isn't a PDF, PNG, JPG or WebP file.`);
                        continue;
                    }
                    if (f.size > maxFileBytes) {
                        onReject(`${original.name} is larger than ${Math.round(maxFileBytes / 1024 / 1024)} MB.`);
                        continue;
                    }
                    accepted.push(f);
                }
            } catch (err) {
                onReject(err instanceof Error ? err.message : `Couldn't add ${original.name}.`);
            } finally {
                setPreparing((n) => n - 1);
            }
        }
        const current = filesRef.current;
        const fresh = accepted.filter((f) => !current.some((e) => e.name === f.name && e.size === f.size));
        const next = [...current, ...fresh];
        if (next.length > maxFiles) onReject(`You can add up to ${maxFiles} pages at a time.`);
        onChange(next.slice(0, maxFiles));
    };

    const move = (from: number, to: number) => {
        const next = [...files];
        const [item] = next.splice(from, 1);
        next.splice(to, 0, item);
        onChange(next);
    };

    const full = files.length >= maxFiles;
    const busy = disabled || preparing > 0;

    return (
        <div className="space-y-3">
            {/* Phones: a small picture of what to do, until the first page is added */}
            {files.length === 0 && (
                <div className="group flex items-center gap-3 rounded-xl bg-ev-subtle px-3 py-2 sm:hidden">
                    <AnswerSheetArt className="h-16 w-24 shrink-0" />
                    <p className="text-sm text-ev-text">
                        Snap each page of your answer. We&apos;ll check it like an examiner would.
                    </p>
                </div>
            )}

            {/* Phones: big "take photo" button first, since that's how most answers arrive. */}
            <div className="grid grid-cols-2 gap-2 sm:hidden">
                <button
                    type="button"
                    disabled={busy || full}
                    onClick={() => cameraRef.current?.click()}
                    className="flex h-14 items-center justify-center gap-2 rounded-xl bg-ev-accent text-sm font-semibold text-white shadow-sm transition active:scale-[0.98] disabled:opacity-50"
                >
                    <Camera className="h-5 w-5" /> Take photo
                </button>
                <button
                    type="button"
                    disabled={busy || full}
                    onClick={() => pickerRef.current?.click()}
                    className="flex h-14 items-center justify-center gap-2 rounded-xl border border-ev-border bg-ev-surface text-sm font-semibold text-ev-text shadow-sm transition active:scale-[0.98] disabled:opacity-50"
                >
                    <UploadCloud className="h-5 w-5 text-ev-accent" /> Upload
                </button>
            </div>

            {/* Larger screens: drag and drop area. */}
            <motion.button
                type="button"
                disabled={busy || full}
                onClick={() => pickerRef.current?.click()}
                onDragEnter={(e) => {
                    e.preventDefault();
                    dragDepth.current += 1;
                    setDragging(true);
                }}
                onDragOver={(e) => e.preventDefault()}
                onDragLeave={() => {
                    dragDepth.current -= 1;
                    if (dragDepth.current <= 0) setDragging(false);
                }}
                onDrop={(e) => {
                    e.preventDefault();
                    dragDepth.current = 0;
                    setDragging(false);
                    if (!busy && e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
                }}
                data-drag={dragging}
                animate={{ scale: dragging ? 1.015 : 1 }}
                transition={{ type: "spring", stiffness: 400, damping: 30 }}
                className={cn(
                    "group relative hidden w-full flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed px-6 py-7 text-center transition-colors sm:flex",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ev-accent/40",
                    dragging
                        ? "border-ev-accent bg-ev-accent/10"
                        : "border-ev-border bg-ev-subtle hover:border-ev-accent/60 hover:bg-ev-accent/5",
                    (busy || full) && "pointer-events-none opacity-60",
                )}
            >
                <AnswerSheetArt className="mb-2 h-24 w-36" />
                <p className="text-sm font-medium text-ev-text">
                    {dragging ? "Drop to add pages" : (
                        <>
                            <span className="text-ev-accent">Click to upload</span> or drag your answer sheet here
                        </>
                    )}
                </p>
                <p className="mt-1 text-xs text-ev-muted">Photos or PDF · up to {maxFiles} pages</p>
            </motion.button>

            <p className="text-xs text-ev-muted sm:hidden">
                Photograph each page flat, in good light. Add pages in the order you wrote them.
            </p>

            <input
                ref={pickerRef}
                type="file"
                multiple
                accept="application/pdf,image/*"
                className="hidden"
                onChange={(e) => {
                    if (e.target.files) void addFiles(e.target.files);
                    e.target.value = "";
                }}
            />
            <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                    if (e.target.files) void addFiles(e.target.files);
                    e.target.value = "";
                }}
            />

            <div className="space-y-2">
                <AnimatePresence initial={false}>
                    {files.map((file, index) => (
                        <motion.div
                            key={`${file.name}-${file.size}-${file.lastModified}`}
                            layout
                            initial={{ opacity: 0, y: -6, height: 0 }}
                            animate={{ opacity: 1, y: 0, height: "auto" }}
                            exit={{ opacity: 0, x: 16, height: 0 }}
                            transition={{ duration: 0.2 }}
                            className="overflow-hidden"
                        >
                            <div className="flex items-center gap-3 rounded-xl border border-ev-border bg-ev-surface p-2">
                                {/* The page lands like a sheet dropped on a desk */}
                                <motion.div
                                    initial={{ opacity: 0, y: -14, rotate: index % 2 ? 7 : -7 }}
                                    animate={{ opacity: 1, y: 0, rotate: 0 }}
                                    transition={{ type: "spring", stiffness: 380, damping: 16, delay: 0.05 }}
                                    className="flex h-14 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-ev-subtle shadow-sm ring-1 ring-ev-border"
                                >
                                    <Thumb file={file} />
                                </motion.div>
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-semibold text-ev-text">Page {index + 1}</p>
                                    <p className="truncate text-xs text-ev-muted">
                                        {file.name} · {formatSize(file.size)}
                                    </p>
                                </div>
                                {files.length > 1 && (
                                    <div className="flex">
                                        <button
                                            type="button"
                                            disabled={disabled || index === 0}
                                            onClick={() => move(index, index - 1)}
                                            aria-label={`Move page ${index + 1} up`}
                                            className={cn(iconButton, "hover:bg-ev-subtle hover:text-ev-text")}
                                        >
                                            <ArrowUp className="h-4 w-4" />
                                        </button>
                                        <button
                                            type="button"
                                            disabled={disabled || index === files.length - 1}
                                            onClick={() => move(index, index + 1)}
                                            aria-label={`Move page ${index + 1} down`}
                                            className={cn(iconButton, "hover:bg-ev-subtle hover:text-ev-text")}
                                        >
                                            <ArrowDown className="h-4 w-4" />
                                        </button>
                                    </div>
                                )}
                                <button
                                    type="button"
                                    disabled={disabled}
                                    onClick={() => onChange(files.filter((_, i) => i !== index))}
                                    aria-label={`Remove page ${index + 1}`}
                                    className={cn(iconButton, "hover:bg-ev-danger/10 hover:text-ev-danger")}
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>
                        </motion.div>
                    ))}
                </AnimatePresence>

                <AnimatePresence>
                    {preparing > 0 && (
                        <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            className="flex items-center gap-2 overflow-hidden px-1 text-xs text-ev-muted"
                        >
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Preparing {preparing} photo{preparing > 1 ? "s" : ""}…
                        </motion.div>
                    )}
                </AnimatePresence>

                {files.length > 0 && !full && (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => cameraRef.current?.click()}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-ev-border text-sm font-medium text-ev-muted transition-colors hover:border-ev-accent/50 hover:text-ev-accent disabled:opacity-50 sm:hidden"
                    >
                        <Camera className="h-4 w-4" /> Add another page
                    </button>
                )}
            </div>
        </div>
    );
}
