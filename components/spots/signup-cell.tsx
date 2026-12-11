import type { ReactNode } from "react";

/** Push NS5: the first 6 cards, then the newsletter form as one full-width grid cell, then the rest of the cards. */
export function withSignupAfterSix(cards: ReactNode[], signup: ReactNode): ReactNode[] {
  const cell = <div key="newsletter-signup" className="col-span-full">{signup}</div>;
  return [...cards.slice(0, 6), cell, ...cards.slice(6)];
}

