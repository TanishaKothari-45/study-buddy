"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FileText, ImageIcon, UploadCloud, X } from "lucide-react";
import { cn } from "@/lib/utils";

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
    if (url) {
        // eslint-disable-next-line @next/next/no-img-element
        return <img src={url} alt="" className="h-full w-full object-cover" />;
    }
    return <FileText className="h-5 w-5 text-ev-accent" />;
}

export function AnswerDropzone({
    files,
    onChange,
    onReject,
    disabled,
}: {
    files: File[];
    onChange: (files: File[]) => void;
    onReject: (message: string) => void;
    disabled?: boolean;
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [dragging, setDragging] = useState(false);
    const dragDepth = useRef(0);

    const addFiles = (incoming: FileList | File[]) => {
        const list = Array.from(incoming);
        const accepted: File[] = [];
        for (const f of list) {
            if (!ACCEPTED_TYPES.includes(f.type)) {
                onReject(`${f.name} isn't a PDF, PNG, JPG or WebP file.`);
                continue;
            }
            if (f.size > MAX_FILE_BYTES) {
                onReject(`${f.name} is larger than 10 MB.`);
                continue;
            }
            const duplicate = files.some((e) => e.name === f.name && e.size === f.size);
            if (!duplicate) accepted.push(f);
        }
        const next = [...files, ...accepted];
        if (next.length > MAX_FILES) {
            onReject(`You can add up to ${MAX_FILES} pages at a time.`);
        }
        onChange(next.slice(0, MAX_FILES));
    };

    return (
        <div className="space-y-3">
            <motion.button
                type="button"
                disabled={disabled}
                onClick={() => inputRef.current?.click()}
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
                    if (!disabled && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
                }}
                animate={{ scale: dragging ? 1.015 : 1 }}
                transition={{ type: "spring", stiffness: 400, damping: 30 }}
                className={cn(
                    "group relative flex w-full flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ev-accent/40",
                    dragging
                        ? "border-ev-accent bg-ev-accent/10"
                        : "border-ev-border bg-ev-subtle hover:border-ev-accent/60 hover:bg-ev-accent/5",
                    disabled && "pointer-events-none opacity-60",
                )}
            >
                <motion.div
                    animate={{ y: dragging ? -4 : 0 }}
                    className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-ev-surface shadow-sm ring-1 ring-ev-border transition-transform group-hover:-translate-y-0.5"
                >
                    <UploadCloud className="h-6 w-6 text-ev-accent" />
                </motion.div>
                <p className="text-sm font-medium text-ev-text">
                    {dragging ? "Drop to add pages" : (
                        <>
                            <span className="text-ev-accent">Click to upload</span> or drag your answer sheet here
                        </>
                    )}
                </p>
                <p className="mt-1 text-xs text-ev-muted">PDF, PNG, JPG or WebP · up to 10 MB each · {MAX_FILES} pages max</p>
                <input
                    ref={inputRef}
                    type="file"
                    multiple
                    accept={ACCEPTED_TYPES.join(",")}
                    className="hidden"
                    onChange={(e) => {
                        if (e.target.files) addFiles(e.target.files);
                        e.target.value = "";
                    }}
                />
            </motion.button>

            <div className="space-y-2">
                <AnimatePresence initial={false}>
                    {files.map((file, index) => (
                        <motion.div
                            key={`${file.name}-${file.size}`}
                            layout
                            initial={{ opacity: 0, y: -6, height: 0 }}
                            animate={{ opacity: 1, y: 0, height: "auto" }}
                            exit={{ opacity: 0, x: 16, height: 0 }}
                            transition={{ duration: 0.2 }}
                            className="overflow-hidden"
                        >
                            <div className="flex items-center gap-3 rounded-lg border border-ev-border bg-ev-surface p-2 pr-3">
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-ev-subtle">
                                    {file.type.startsWith("image/") ? <Thumb file={file} /> : <FileText className="h-5 w-5 text-ev-accent" />}
                                </div>
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-medium text-ev-text">{file.name}</p>
                                    <p className="flex items-center gap-1 text-xs text-ev-muted">
                                        {file.type.startsWith("image/") ? <ImageIcon className="h-3 w-3" /> : <FileText className="h-3 w-3" />}
                                        Page {index + 1} · {formatSize(file.size)}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    disabled={disabled}
                                    onClick={() => onChange(files.filter((_, i) => i !== index))}
                                    aria-label={`Remove ${file.name}`}
                                    className="rounded-full p-1.5 text-ev-muted transition-colors hover:bg-ev-danger/10 hover:text-ev-danger disabled:opacity-50"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>
                        </motion.div>
                    ))}
                </AnimatePresence>
            </div>
        </div>
    );
}
