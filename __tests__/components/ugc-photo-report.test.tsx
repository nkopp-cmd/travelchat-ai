import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhotoGrid } from "@/components/ugc/photo-grid";
import { ReportButton } from "@/components/ugc/report-button";
import { SpotRoom } from "@/components/spots/spot-room";

// shared/plans/localley-spot-live-community.md item 5B: photo grid, report button, room photo send.
const A = "11111111-1111-4111-8111-111111111111";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
    fetchMock = vi.fn(async () => json(201, { status: "ok" }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("WebSocket", class { close() { /* no-op */ } });
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ugc photo and report UI", () => {
    it("shows lazy small photos that link to the large one, each with its own report target", () => {
        render(<PhotoGrid parentId="m1" reportType="message_image" alt="Photo from Ann"
            photos={[{ position: 0, src: "/api/ugc/media/rooms/o/a.webp", small: "/api/ugc/media/rooms/o/a.s.webp", w: 800, h: 600 }]} />);
        const img = screen.getByAltText("Photo from Ann");
        expect(img.getAttribute("loading")).toBe("lazy");
        expect(img.getAttribute("src")).toBe("/api/ugc/media/rooms/o/a.s.webp");
        expect(img.closest("a")?.getAttribute("href")).toBe("/api/ugc/media/rooms/o/a.webp");
        expect(screen.getByText("Report photo")).toBeTruthy();
    });

    it("sends one report with the chosen reason and says thank you", async () => {
        render(<ReportButton targetType="review" targetId="r1" />);
        fireEvent.click(screen.getByTestId("ugc-report"));
        fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "abuse" } });
        fireEvent.click(screen.getByTestId("ugc-report-send"));
        await waitFor(() => expect(screen.getByTestId("ugc-reported")).toBeTruthy());
        expect(fetchMock).toHaveBeenCalledWith("/api/ugc/report", expect.objectContaining({
            method: "POST", body: JSON.stringify({ targetType: "review", targetId: "r1", reason: "abuse" }),
        }));
    });

    it("asks to sign in when the report is anonymous", async () => {
        fetchMock.mockResolvedValueOnce(json(401, { error: "x" }));
        render(<ReportButton targetType="message" targetId="m1" />);
        fireEvent.click(screen.getByTestId("ugc-report"));
        fireEvent.click(screen.getByTestId("ugc-report-send"));
        await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Sign in to report."));
    });

    it("sends a photo-only room message as multipart", async () => {
        fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => init?.method === "POST"
            ? json(201, { status: "ok", message: { id: "m2", author: "Ann", body: "", createdAt: new Date().toISOString(), photos: [] } })
            : json(200, { status: "ok", messages: [] }));
        render(<SpotRoom spotId={A} />);
        const input = await screen.findByTestId("ugc-photo-input");
        fireEvent.change(input, { target: { files: [new File([new Uint8Array(4)], "a.jpg", { type: "image/jpeg" })] } });
        const send = screen.getByTestId("spot-room-send") as HTMLButtonElement;
        expect(send.disabled).toBe(false);
        fireEvent.click(send);
        await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
        const [, init] = fetchMock.mock.calls.find(([, i]) => i?.method === "POST") as [string, RequestInit];
        expect(init.body).toBeInstanceOf(FormData);
        const form = init.body as FormData;
        expect(form.get("body")).toBe("");
        expect((form.getAll("photos")[0] as File).name).toBe("a.jpg");
    });
});
