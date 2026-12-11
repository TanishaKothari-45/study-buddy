/**
 * Turns each page of a PDF into a JPEG in the browser, before upload.
 *
 * Why: the report's photo strips crop the student's own page around a flagged
 * line, which needs an image of each page. Converting here keeps the server
 * simple: a PDF answer is uploaded exactly like phone photos.
 * pdf.js is loaded only when a PDF is actually added.
 */

const LONG_SIDE = 2000; // px; matches the photo path (sharp enough for handwriting)
const JPEG_QUALITY = 0.85;

export async function pdfToImages(file: File, maxPages: number): Promise<File[]> {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await task.promise;
    const base = file.name.replace(/\.pdf$/i, "");
    const out: File[] = [];
    try {
        const count = Math.min(doc.numPages, maxPages);
        for (let n = 1; n <= count; n++) {
            const page = await doc.getPage(n);
            const unit = page.getViewport({ scale: 1 });
            const scale = LONG_SIDE / Math.max(unit.width, unit.height);
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(viewport.width);
            canvas.height = Math.round(viewport.height);
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("This browser can't draw the PDF pages.");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvas, canvasContext: ctx, viewport }).promise;
            page.cleanup();
            const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
            if (!blob) throw new Error("Couldn't turn a PDF page into an image.");
            out.push(new File([blob], `${base}-page-${n}.jpg`, { type: "image/jpeg" }));
        }
    } finally {
        await task.destroy();
    }
    return out;
}
