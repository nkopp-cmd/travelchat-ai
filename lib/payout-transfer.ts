// Push PE2: one Stripe transfer per guide earning. The idempotency key ties a transfer to the earning row and its
// amount, so a double click or two concurrent execute calls get Stripe's first transfer back instead of paying twice.
export type EarningTransfer = { amountCents: number; idempotencyKey: string };

export function earningTransfer(earning: { id: string; gross_amount: number | string | null }): EarningTransfer | null {
    const gross = Number(earning.gross_amount);
    if (!earning.id || !Number.isFinite(gross)) return null;
    const amountCents = Math.round(gross * 100);
    if (amountCents <= 0) return null;
    return { amountCents, idempotencyKey: `localley-guide-earning-${earning.id}-${amountCents}` };
}
