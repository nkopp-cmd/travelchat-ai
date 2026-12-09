import "server-only";
import { currentUser } from "@/lib/auth/server";
import { textProblem } from "@/lib/ugc/rules";

/** Spam-word and link rule for review text (item 5B). A failed account lookup counts as a new account. */
export async function reviewTextProblem(comment: string | null | undefined): Promise<string | null> {
    if (!comment) return null;
    let createdAt: number | null = null;
    try {
        createdAt = (await currentUser())?.createdAt ?? null;
    } catch {
        createdAt = null;
    }
    return textProblem(comment, createdAt);
}
