import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SpotJsonLd } from '@/components/seo/json-ld';

// QE3: AggregateRating comes only from visible community reviews (count + average of hidden = 0 rows).
function ld(reviewCount: number, averageRating: number) {
    const { container } = render(<SpotJsonLd name="Sajik Park" description="A park" category="park" address="Seoul"
        url="/spots/x" localleyScore={5} reviewCount={reviewCount} averageRating={averageRating} />);
    return JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!);
}

describe('SpotJsonLd rating', () => {
    it('has no AggregateRating without visible reviews', () => {
        expect(ld(0, 0).aggregateRating).toBeUndefined();
    });
    it('reports the visible review average and count on a 1-5 scale', () => {
        expect(ld(3, 4.3).aggregateRating).toEqual({ '@type': 'AggregateRating', ratingValue: 4.3, bestRating: 5, worstRating: 1, reviewCount: 3 });
    });
});
