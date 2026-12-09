// Review text rules (shared/plans/localley-spot-live-community.md item 6). Shared by the API and the review form.
export const REVIEW_TEXT_MIN = 20;
export const REVIEW_TEXT_MAX = 2000;

/** The trimmed review text, or null when it is not a string of 20-2,000 characters. */
export function reviewText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= REVIEW_TEXT_MIN && text.length <= REVIEW_TEXT_MAX ? text : null;
}

export type ReviewInput = { rating: number; comment: string | null; visitDate: string | null };

/** Validated create (all fields) or partial edit input, or null. Text is required on create and may not be cleared. */
export function parseReviewInput(body: unknown, partial = false): Partial<ReviewInput> | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const value = body as Record<string, unknown>;
  if (!partial || value.rating !== undefined) {
    if (!Number.isInteger(value.rating) || (value.rating as number) < 1 || (value.rating as number) > 5) return null;
  }
  // Text is required on create and may not be cleared on edit (20-2,000 characters, trimmed).
  const comment = value.comment === undefined ? undefined : reviewText(value.comment);
  if (comment === null || (!partial && comment === undefined)) return null;
  if (value.visitDate !== undefined && value.visitDate !== null
    && (typeof value.visitDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.visitDate)
      || Number.isNaN(Date.parse(value.visitDate)))) return null;
  if (!partial) return { rating: value.rating as number,
    comment: comment as string,
    visitDate: (value.visitDate as string | null | undefined) ?? null };
  return { ...(value.rating !== undefined ? { rating: value.rating as number } : {}),
    ...(comment !== undefined ? { comment } : {}),
    ...(value.visitDate !== undefined ? { visitDate: value.visitDate as string | null } : {}) };
}
