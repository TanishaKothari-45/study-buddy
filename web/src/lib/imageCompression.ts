/**
 * Shrinks phone photos before upload. A 12 MP camera photo is often 4–8 MB;
 * resized to 2400 px on the long side as a JPEG it is usually under 1 MB and
 * still sharp enough for Gemini to read handwriting. This makes uploads over
 * mobile data much faster.
 *
 * It also converts formats the backend doesn't take (HEIC from iPhones, for
 * example) to JPEG when the browser can decode them.
 */

const MAX_DIMENSION = 2400;
const JPEG_QUALITY = 0.85;
const SKIP_BELOW_BYTES = 1.2 * 1024 * 1024;
const PASSTHROUGH_TYPES = ["image/jpeg", "image/png", "image/webp"];

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
    if (typeof createImageBitmap === "function") {
        try {
            // Applies the photo's EXIF rotation so portrait shots stay upright.
            return await createImageBitmap(file, { imageOrientation: "from-image" });
        } catch {
            // Fall through to <img>, which some browsers decode more formats with.
        }
    }
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
    } finally {
        URL.revokeObjectURL(url);
    }
}

export async function prepareImageForUpload(file: File): Promise<File> {
    if (!file.type.startsWith("image/") && !/\.(heic|heif)$/i.test(file.name)) return file;
    if (PASSTHROUGH_TYPES.includes(file.type) && file.size <= SKIP_BELOW_BYTES) return file;

    let source: ImageBitmap | HTMLImageElement;
    try {
        source = await decode(file);
    } catch {
        // Can't decode it here. Hand it back untouched if the backend accepts it.
        if (PASSTHROUGH_TYPES.includes(file.type)) return file;
        throw new Error(`${file.name} is in a format this browser can't open. Take the photo as JPEG and try again.`);
    }

    const width = "naturalWidth" in source ? source.naturalWidth : source.width;
    const height = "naturalHeight" in source ? source.naturalHeight : source.height;
    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    if ("close" in source) source.close();

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob) return file;
    // Keep the original if compression didn't actually help.
    if (PASSTHROUGH_TYPES.includes(file.type) && blob.size >= file.size) return file;

    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
}
