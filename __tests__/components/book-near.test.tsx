import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BookNear } from "@/components/booking/book-near";

describe("BookNear (Push BK1)", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("renders nothing without any partner id", () => {
        vi.stubEnv("BOOKING_AFFILIATE_ID", "");
        vi.stubEnv("KLOOK_AFFILIATE_ID", "");
        vi.stubEnv("GETYOURGUIDE_PARTNER_ID", "");
        expect(renderToStaticMarkup(<BookNear city="Seoul" countryCode="KR" source="book-spot" />)).toBe("");
    });

    it("shows the tours row with GetYourGuide only (today's keys), sponsored links and the commission note", () => {
        vi.stubEnv("BOOKING_AFFILIATE_ID", "");
        vi.stubEnv("KLOOK_AFFILIATE_ID", "");
        vi.stubEnv("GETYOURGUIDE_PARTNER_ID", "AB12CDE");
        const html = renderToStaticMarkup(<BookNear city="Seoul" countryCode="KR" source="book-spot" />);
        expect(html).toContain('data-testid="book-near-tours"');
        expect(html).not.toContain("book-near-stay");
        expect(html).toContain("sponsored");
        expect(html).toContain("commission");
        expect(html).not.toContain("AB12CDE");
    });
});
