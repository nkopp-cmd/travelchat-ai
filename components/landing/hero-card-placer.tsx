"use client";

import { useEffect } from "react";
import { observeHeroCard } from "@/lib/landing/observe-hero-card";

export function HeroCardPlacer() {
    useEffect(observeHeroCard, []);
    return null;
}
