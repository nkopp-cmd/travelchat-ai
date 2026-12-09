"use client";

import { useEffect, useMemo } from "react";

// File input with previews for room and review photos (item 5B). The server checks type and size again.
export const PHOTO_MAX_MB = 8;

export function PhotoPicker({ id, files, onChange, max }: { id: string; files: File[]; onChange: (files: File[]) => void; max: number }) {
    const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
    useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);
    return (
        <div className="space-y-2">
            <label htmlFor={id} className="inline-flex min-h-11 cursor-pointer items-center rounded-lg bg-surface px-3 text-sm font-semibold">
                {files.length ? `${files.length} of ${max} photos` : `Add photos (max ${max})`}
            </label>
            <input id={id} data-testid="ugc-photo-input" type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple className="sr-only"
                onChange={(e) => {
                    const picked = Array.from(e.target.files ?? []).filter((file) => file.size <= PHOTO_MAX_MB * 1024 * 1024);
                    onChange([...files, ...picked].slice(0, max));
                    e.target.value = "";
                }} />
            {files.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                    {previews.map((url, index) => (
                        <li key={url} className="relative">
                            {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                            <img src={url} alt="" width={64} height={64} className="h-16 w-16 rounded-md object-cover" />
                            <button type="button" aria-label="Remove photo" onClick={() => onChange(files.filter((_, i) => i !== index))}
                                className="absolute -right-1 -top-1 h-6 w-6 rounded-full bg-raised text-xs">×</button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
