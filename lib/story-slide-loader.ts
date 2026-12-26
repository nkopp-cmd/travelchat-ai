/**
 * Loads rendered story slides for the story dialog. One slide costs the server about 5 s of CPU and is a 3-5 MB PNG,
 * so each slide is requested once and its bytes serve the preview, the cloud save and the downloads.
 * A slide that failed after its retries is forgotten: the next load() asks for that slide only.
 */
export interface LoadedSlide { blob: Blob; previewUrl: string }
export interface StorySlideLoader { load(url: string): Promise<LoadedSlide>; dispose(): void }

const PARALLEL = 3;
export const RETRY_DELAYS_MS = [1000, 4000];
/** No byte for this long means a dead connection. The server draws a slide in 30 s at most (route maxDuration). */
export const STALL_MS = 45_000;

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

/** A dropped connection can leave a cut-off file: check that the PNG starts and ends as a PNG. */
async function isWholePng(blob: Blob): Promise<boolean> {
    const matches = async (part: Blob, expected: number[]) => {
        const bytes = new Uint8Array(await part.arrayBuffer());
        return expected.every((byte, i) => bytes[i] === byte);
    };
    return blob.size > 16 && await matches(blob.slice(0, 8), PNG_HEAD) && await matches(blob.slice(-8), PNG_END);
}

/** Runs `attempt` again after a dropped connection or a server error; `false` from `retry` stops at once. */
export async function withRetries<T>(attempt: () => Promise<T>, retry: (error: unknown) => boolean): Promise<T> {
    for (let tries = 0; ; tries++) {
        try {
            return await attempt();
        } catch (error) {
            if (tries >= RETRY_DELAYS_MS.length || !retry(error)) throw error;
            await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[tries]));
        }
    }
}

/** The server refused the request; asking again gives the same answer. */
export class RefusedError extends Error {}

export function failFor(status: number): Error {
    const retryable = status >= 500 || status === 408 || status === 429;
    return retryable ? new Error(`HTTP ${status}`) : new RefusedError(`HTTP ${status}`);
}

/** GET that also ends when the connection goes silent; a slow connection that still delivers bytes may take its time. */
async function fetchBlob(url: string, closed: AbortSignal): Promise<Blob> {
    const request = new AbortController();
    const stop = () => request.abort();
    let timer = setTimeout(stop, STALL_MS);
    closed.addEventListener("abort", stop);
    try {
        if (closed.aborted) throw new Error("Slides were closed");
        const res = await fetch(url, { signal: request.signal });
        if (!res.ok) throw failFor(res.status);
        if (!res.body) return await res.blob();
        const reader = res.body.getReader();
        const parts: BlobPart[] = [];
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return new Blob(parts, { type: "image/png" });
            parts.push(value);
            clearTimeout(timer);
            timer = setTimeout(stop, STALL_MS);
        }
    } finally {
        clearTimeout(timer);
        closed.removeEventListener("abort", stop);
    }
}

export function createStorySlideLoader(): StorySlideLoader {
    const slides = new Map<string, Promise<LoadedSlide>>();
    const previewUrls: string[] = [];
    const waiting: Array<() => void> = [];
    const abort = new AbortController();
    let active = 0;

    const fetchSlide = async (url: string): Promise<LoadedSlide> => {
        if (active < PARALLEL) active++;
        else await new Promise<void>((resolve) => waiting.push(resolve)); // The finished slide hands over its place.
        try {
            const blob = await withRetries(async () => {
                const png = await fetchBlob(url, abort.signal);
                if (!await isWholePng(png)) throw new Error("Slide is not a complete PNG");
                return png;
            }, (error) => !abort.signal.aborted && !(error instanceof RefusedError));
            if (abort.signal.aborted) throw new Error("Slides were closed");
            const previewUrl = URL.createObjectURL(blob);
            previewUrls.push(previewUrl);
            return { blob, previewUrl };
        } finally {
            const next = waiting.shift();
            if (next) next();
            else active--;
        }
    };

    return {
        load(url) {
            const known = slides.get(url);
            if (known) return known;
            const slide = fetchSlide(url);
            slides.set(url, slide);
            slide.catch(() => slides.delete(url));
            return slide;
        },
        dispose() {
            abort.abort();
            slides.clear();
            previewUrls.splice(0).forEach((url) => URL.revokeObjectURL(url));
        },
    };
}
