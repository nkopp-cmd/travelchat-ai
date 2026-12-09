import { ReportButton, type ReportTargetType } from "./report-button";

// Small photos of a message or review (item 5B). Each opens the large WebP; each can be reported on its own.
export interface PhotoView { position: number; src: string; small: string; w: number; h: number }

export function PhotoGrid({ photos, parentId, reportType, alt }: {
    photos: PhotoView[]; parentId: string; reportType?: Extract<ReportTargetType, "message_image" | "review_image">; alt: string;
}) {
    if (!photos.length) return null;
    return (
        <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="ugc-photos">
            {photos.map((photo) => (
                <li key={photo.position} className="space-y-1">
                    <a href={photo.src} target="_blank" rel="noopener" className="block overflow-hidden rounded-lg bg-surface">
                        {/* eslint-disable-next-line @next/next/no-img-element -- R2 WebP, already sized; next/image would re-proxy it */}
                        <img src={photo.small} alt={alt} width={photo.w} height={photo.h} loading="lazy" decoding="async"
                            className="aspect-[4/3] h-auto w-full object-cover" />
                    </a>
                    {reportType && <ReportButton targetType={reportType} targetId={`${parentId}:${photo.position}`} label="Report photo" />}
                </li>
            ))}
        </ul>
    );
}
