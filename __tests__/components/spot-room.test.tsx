import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_RECONNECTS, SpotRoom } from "@/components/spots/spot-room";

// shared/plans/localley-spot-live-community.md item 4: spot room chat client.
const A = "11111111-1111-4111-8111-111111111111";
const MSG = { id: "m1", author: "Ann L.", body: "Queue is short", createdAt: new Date().toISOString() };

class FakeSocket {
    static all: FakeSocket[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    closed = false;
    constructor(public url: string) { FakeSocket.all.push(this); }
    close() { this.closed = true; }
}

let fetchMock: ReturnType<typeof vi.fn>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
    FakeSocket.all = [];
    vi.stubGlobal("WebSocket", FakeSocket);
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "POST"
        ? json(201, { status: "ok", message: { ...MSG, id: "m2", body: "Thanks" } })
        : json(200, { status: "ok", messages: [MSG] }));
    vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("SpotRoom", () => {
    it("renders nothing while the room is unavailable", async () => {
        fetchMock.mockImplementation(async () => json(200, { status: "unavailable" }));
        const { container } = render(<SpotRoom spotId={A} />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(container.textContent).toBe("");
        expect(FakeSocket.all).toHaveLength(0);
    });

    it("lists messages, opens one socket and merges pushed messages by id", async () => {
        render(<SpotRoom spotId={A} />);
        await screen.findByTestId("spot-room");
        expect(screen.getByTestId("spot-room-messages").textContent).toContain("Queue is short");
        expect(FakeSocket.all).toHaveLength(1);
        expect(FakeSocket.all[0].url).toBe(`ws://${window.location.host}/ws/spot-room/${A}`);
        act(() => {
            FakeSocket.all[0].onmessage?.({ data: JSON.stringify({ type: "message", message: MSG }) });
            FakeSocket.all[0].onmessage?.({ data: JSON.stringify({ type: "message", message: { ...MSG, id: "m3", body: "Open till 10" } }) });
            FakeSocket.all[0].onmessage?.({ data: "not json" });
        });
        expect(screen.getByTestId("spot-room-messages").querySelectorAll("li")).toHaveLength(2);
    });

    it("posts a message and shows the sign-in link on 401", async () => {
        render(<SpotRoom spotId={A} />);
        fireEvent.change(await screen.findByTestId("spot-room-input"), { target: { value: "Thanks" } });
        fireEvent.click(screen.getByTestId("spot-room-send"));
        await waitFor(() => expect(screen.getByTestId("spot-room-messages").textContent).toContain("Thanks"));
        fetchMock.mockImplementation(async () => json(401, { error: "Sign in to post" }));
        fireEvent.change(screen.getByTestId("spot-room-input"), { target: { value: "again" } });
        fireEvent.click(screen.getByTestId("spot-room-send"));
        expect((await screen.findByTestId("spot-room-signin")).textContent).toContain("Sign up to send your message");
        // Push QE1: the typed text survives sign-up and comes back once.
        cleanup();
        fetchMock.mockImplementation(async () => json(200, { status: "ok", messages: [MSG] }));
        render(<SpotRoom spotId={A} />);
        expect(((await screen.findByTestId("spot-room-input")) as HTMLTextAreaElement).value).toBe("again");
        expect(window.localStorage.getItem(`ll-draft:room:${A}`)).toBeNull();
    });

    it("stops reconnecting after MAX_RECONNECTS closes", async () => {
        render(<SpotRoom spotId={A} />);
        await screen.findByTestId("spot-room");
        vi.useFakeTimers();
        for (let i = 0; i < MAX_RECONNECTS + 3; i++) {
            act(() => { FakeSocket.all.at(-1)?.onclose?.(); });
            act(() => { vi.advanceTimersByTime(60_000); });
        }
        expect(FakeSocket.all).toHaveLength(1 + MAX_RECONNECTS);
    });
});
