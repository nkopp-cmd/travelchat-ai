import type { ComponentType } from "react";
import { Camera, Coffee, MapPin, Moon, ShoppingBag, Sparkles, Store, Ticket, Train, Trees, Utensils, type IconProps } from "@/components/ui/icons";
import type { PinTone } from "@/lib/spots/pin-clusters";

/** Beauty uses the filled glyph (plan B1: filled, no outline). */
function BeautyIcon(props: IconProps) {
    return <Sparkles {...props} weight="fill" />;
}

/** One icon per category tone: map pins, pin cards and the photo tile share it. */
export const TONE_ICONS: Record<PinTone, ComponentType<IconProps>> = {
    food: Utensils, cafe: Coffee, nightlife: Moon, shopping: ShoppingBag, market: Store,
    outdoor: Trees, culture: Camera, entertainment: Ticket, transport: Train, beauty: BeautyIcon, other: MapPin,
};
