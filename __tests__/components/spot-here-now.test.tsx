import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HereNow } from "@/components/spots/here-now";

// shared/plans/localley-spot-live-community.md item 3: count only, one-tap check-in within 150 m, no position sent.
const SPOT_ID = "11111111-1111-4111-8111-111111111111";
const SPOT = { lat: 37.566535, lng: 126.977969 };
const NEAR = { lat: 37.5672, lng: 126.978 }; // ~75 m
const FAR = { lat: 37.575929, lng: 126.976849 }; // ~1 km

const fetchMock = vi.fn();
const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("HereNow", () => {
    it("renders nothing while the feature is unavailable", async () => {
        fetchMock.mockReturnValueOnce(reply(200, { status: "unavailable" }));
        const { container } = render(<HereNow spotId={SPOT_ID} spot={SPOT} user={NEAR} />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(container.textContent).toBe("");
    });

    it("never asks the server for a non-spot id", () => {
        render(<HereNow spotId="demo-1" spot={SPOT} user={NEAR} />);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("shows only the count when the visitor is far away", async () => {
        fetchMock.mockReturnValueOnce(reply(200, { status: "ok", count: 3, mine: false }));
        render(<HereNow spotId={SPOT_ID} spot={SPOT} user={FAR} />);
        expect((await screen.findByTestId("here-now-count")).textContent).toContain("3 here now");
        expect(screen.queryByTestId("here-now-checkin")).toBeNull();
    });

    it("checks in with one tap within 150 m and sends no position", async () => {
        fetchMock.mockReturnValueOnce(reply(200, { status: "ok", count: 0, mine: false }))
            .mockReturnValueOnce(reply(200, { status: "ok", count: 1, mine: true }));
        render(<HereNow spotId={SPOT_ID} spot={SPOT} user={NEAR} />);
        fireEvent.click(await screen.findByTestId("here-now-checkin"));
        expect((await screen.findByTestId("here-now-count")).textContent).toContain("1 here now");
        expect(screen.queryByTestId("here-now-checkin")).toBeNull();
        const [path, init] = fetchMock.mock.calls[1];
        expect(path).toBe(`/api/spots/${SPOT_ID}/here-now`);
        expect(init.method).toBe("POST");
        expect(init.body).toBeUndefined();
        expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(String(NEAR.lat));
    });

    it("sends a signed-out visitor to sign up", async () => {
        fetchMock.mockReturnValueOnce(reply(200, { status: "ok", count: 0, mine: false }))
            .mockReturnValueOnce(reply(401, { error: "Sign in to check in" }));
        render(<HereNow spotId={SPOT_ID} spot={SPOT} user={NEAR} />);
        fireEvent.click(await screen.findByTestId("here-now-checkin"));
        const link = await screen.findByText("Sign in to check in");
        expect(link.getAttribute("href")).toMatch(/^\/sign-up\?redirect_url=/);
    });
});
