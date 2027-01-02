import { act, startTransition, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { FirstLoad, markStarted } from "@/components/layout/first-load";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("shows the skeleton on a first load; a later page waits behind the old one and opens at once", async () => {
  vi.useFakeTimers();
  const open: Record<string, () => void> = {}, ready = new Set<string>(), waits: Record<string, Promise<void>> = {};
  function Page({ name }: { name: string }) {
    if (!ready.has(name)) throw (waits[name] ??= new Promise((resolve) => { open[name] = () => { ready.add(name); resolve(); }; }));
    return <p>{name}</p>;
  }
  function App() {
    const [name, setName] = useState("one");
    useEffect(() => markStarted(), []);
    return (
      <div onClick={() => startTransition(() => setName("two"))}>
        <FirstLoad key={name} fallback={<i>skeleton</i>}><Page name={name} /></FirstLoad>
      </div>
    );
  }
  const box = document.body.appendChild(document.createElement("div")), root = createRoot(box);
  await act(async () => { root.render(<Suspense><App /></Suspense>); });
  expect(box.textContent).toBe("skeleton");
  await act(async () => { open.one(); });
  await act(async () => { vi.advanceTimersByTime(400); });
  expect(box.textContent).toBe("one");
  await act(async () => { box.querySelector("p")!.click(); });
  expect(box.textContent).toBe("one");
  await act(async () => { open.two(); });
  expect(box.textContent).toBe("two");
  await act(async () => { root.unmount(); });
  box.remove();
  vi.useRealTimers();
});
