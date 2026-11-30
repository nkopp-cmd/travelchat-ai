"use client";

import { useEffect } from "react";

export function ServiceWorkerRegistration() {
    useEffect(() => {
        if (!("serviceWorker" in navigator)) return;

        async function refreshRegistration() {
            try {
                // Push opt-in installs the worker. Keep existing workers on the current script.
                const registration = await navigator.serviceWorker.getRegistration("/");
                if (!registration) return;
                await navigator.serviceWorker.register("/sw.js", { scope: "/" });
            } catch (error) {
                console.error("Service worker registration failed:", error);
            }
        }

        void refreshRegistration();
    }, []);

    return null;
}
