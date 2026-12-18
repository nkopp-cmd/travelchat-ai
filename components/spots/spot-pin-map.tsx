"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, LngLatLike, Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ArrowLeft, ArrowRight, Clock, Map as MapIcon, MessageCircle, X } from "@/components/ui/icons";
import { TONE_ICONS } from "@/components/spots/category-tone";
import { EdgeDockLayer } from "@/components/spots/edge-dock-layer";
import { SpotRoomSheet } from "@/components/spots/spot-room-sheet";
import { HereNow } from "@/components/spots/here-now";
import { getDirectVenuePhotos } from "@/components/spots/venue-photo-provider";
import { cardSpotPhotos, spotPhotoPinPath } from "@/lib/spots/own-photo";
import { SCORE_LABELS } from "@/lib/spots/types";
import { clusterBounded, pinFocus, pinTone } from "@/lib/spots/pin-clusters";
import { localleyMapStyle, readMapTokens } from "@/lib/maps/localley-map-style";
import { buildSpotDirectionsUrl } from "@/lib/spots/map-links";
import { accuracyRingPx, distanceMeters, formatDistance, type GeoPoint } from "@/lib/spots/near";
import type { Spot } from "@/types";

// Photo pins on the Localley vector map (shared/plans/map-photo-pins.md, MapLibre since
// localley-landing-map-weather.md step 1). Pins show the spot's own photo, else its stored Google photo
// (the same small URL as its card, so the browser cache serves both with one Photo call); without one, or
// when the photo fails, they show a category tile. Pins never call Place Details.
// MapLibre zoom levels use 512 px tiles: one level below Leaflet's for the same scale.
const NEAR_ZOOM = 15;
const SINGLE_PIN_ZOOM = 14;
const FIT_MAX_ZOOM = 14;
const NO_MERGE_ZOOM = 16;
/** Below this the map is still laying out; the first fit waits for the resize. */
const MIN_FIT_HEIGHT = 160;
const ROUTE_SOURCE = "ll-routes";
const NO_ROUTES: PinRoute[] = [];
const CARD_OFFSET_PX = 30;
/** A downward swipe of this length closes the phone card. */
export const SWIPE_CLOSE_PX = 48;
/** Height of the phone bottom card plus its gap (72px thumb + padding + Details row). */
const BOTTOM_CARD_PX = 150;
const MAX_MARKERS = 60;

interface MarkerSlot { key: string; ids: string[]; host: HTMLElement }

/** The fields a pin and its card read, so non-catalog places (itinerary stops) can use the same pins. */
export type PinSpot = Pick<Spot, "id" | "name" | "category" | "location" | "photos"> &
    Partial<Pick<Spot, "description" | "areaName" | "cityName" | "localleyScore" | "bestTime" | "tips" | "googlePlaceId" | "ownPhoto">> & {
        /** Numbered stop badge, e.g. the visit order on an itinerary day. */
        stop?: { label: string; color: string; ariaPrefix: string };
        /** Card subtitle in place of the area name, e.g. "Day 1 · 9:00 AM". */
        meta?: string;
        /** Details link target; null hides it (no catalog page). Default: /spots/<id>. */
        href?: string | null;
    };

/** A dashed line through one day's stops, in visit order. */
export interface PinRoute { key: string; color: string; points: Array<[number, number]> }

export default function SpotPinMap({ spots, routes = NO_ROUTES, selectedId = null, onSelect, bottomInset = 0, fitKey, dockSpots, user }: {
    spots: PinSpot[];
    /** The visitor's position ("My location"): a blue dot; the map centres on it each time `fix` changes. */
    /** "My location": exact live position (browser only) and its accuracy in metres. */
    user?: { lat: number; lng: number; fix: number; accuracy?: number } | null;
    /** Refit only when this changes (default: every new spots array). Lets pin data fill in without a jump. */
    fitKey?: string;
    /** Spots for the off-screen edge dots (default: all spots); a big index passes only the listed ones. */
    dockSpots?: PinSpot[];
    routes?: PinRoute[];
    /** Pixels at the bottom covered by an overlay (the phone list sheet); the first fit keeps pins above it. */
    bottomInset?: number;
    selectedId?: string | null;
    /** Omit for a static map (e.g. the spot's own detail page): pins become labelled images, no card. */
    onSelect?: (id: string | null) => void;
}) {
    const container = useRef<HTMLDivElement>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const [styleReady, setStyleReady] = useState(false);
    const [loadedMap, setLoadedMap] = useState<MapLibreMap | null>(null);
    const spotsRef = useRef(spots);
    const bottomInsetRef = useRef(bottomInset);
    const fitPendingRef = useRef(false);
    const [slots, setSlots] = useState<MarkerSlot[]>([]);
    const slotsRef = useRef<MarkerSlot[]>([]);
    const [near, setNear] = useState(false);
    const [cardPoint, setCardPoint] = useState<{ x: number; y: number } | null>(null);
    // Closing pans the map and redraws the pins, so focus returns after the redraw.
    const returnFocus = useRef<string | null>(null);
    const selectedRef = useRef(selectedId);
    const titleId = useId();
    const byId = new Map(spots.map((spot) => [spot.id, spot]));
    const selected = selectedId ? byId.get(selectedId) ?? null : null;

    const placeCard = useCallback(() => {
        const map = mapRef.current;
        const spot = selectedId ? spotsRef.current.find((item) => item.id === selectedId) : undefined;
        if (!map || !spot) return setCardPoint(null);
        const point = map.project(lngLat(spot));
        setCardPoint({ x: point.x, y: point.y });
    }, [selectedId]);

    // Markers stay alive while their cluster key stays on screen: a redraw only moves them, and React keeps
    // their portals. Rebuilding up to 60 markers and portals on every call cost ~40 ms of mobile lab TBT.
    const liveRef = useRef(new Map<string, { slot: MarkerSlot; marker: Marker }>());
    const drawFrameRef = useRef(0);
    const lastDrawCenter = useRef<maplibregl.LngLat | null>(null);
    const updateFocus = useCallback((map: MapLibreMap) => {
        const { clientWidth: width, clientHeight: height } = map.getContainer();
        const top = floatingTopInset();
        const bottom = height - bottomInsetRef.current;
        const labels: Array<{ x: number; y: number }> = [];
        for (const { marker, slot } of liveRef.current.values()) {
            if (slot.ids.length > 1) continue;
            const { x, y } = map.project(marker.getLngLat());
            // The face is centred 22px above the geographic anchor. Keep the button at full size.
            const focus = pinFocus(x, y - 22, width, top, bottom);
            const scale = (0.56 + 0.44 * focus).toFixed(2);
            const style = slot.host.style;
            if (style.getPropertyValue("--ll-pin-scale") !== scale) style.setProperty("--ll-pin-scale", scale);
            const show = focus > 0.58 && !labels.some(p => Math.abs(x - p.x) < 88 && Math.abs(y - p.y) < 32);
            if (show) labels.push({ x, y });
            if (slot.host.hasAttribute("data-label") !== show) slot.host.toggleAttribute("data-label", show);
        }
    }, []);
    const drawNow = useCallback(() => {
        drawFrameRef.current = 0;
        const map = mapRef.current;
        if (!map) return;
        const size = { x: map.getContainer().clientWidth, y: map.getContainer().clientHeight };
        const zoom = map.getZoom();
        const points: Array<{ id: string; x: number; y: number }> = [];
        const byKey = new Map<string, PinSpot>();
        for (const spot of spotsRef.current) {
            byKey.set(spot.id, spot);
            const point = map.project(lngLat(spot));
            if (point.x > -60 && point.y > -60 && point.x < size.x + 60 && point.y < size.y + 60) {
                points.push({ id: spot.id, x: point.x, y: point.y });
            }
        }
        // Pins may overlap a little (as in the reference) before they merge into a count bubble.
        // Larger cells when there are too many markers; no pin is ever dropped (the group counts add up).
        const clusters = clusterBounded(points, selectedRef.current ?? null, zoom >= NO_MERGE_ZOOM ? 1 : 40, 34, MAX_MARKERS);
        const live = liveRef.current;
        const kept = new Map<string, { slot: MarkerSlot; marker: Marker }>();
        let changed = clusters.length !== live.size;
        const next: MarkerSlot[] = clusters.map((cluster) => {
            const key = cluster.ids.join("|");
            const only = cluster.ids.length === 1 ? byKey.get(cluster.ids[0]) : undefined;
            const at = only ? lngLat(only) : map.unproject([cluster.x, cluster.y]);
            const old = live.get(key);
            if (old) {
                old.marker.setLngLat(at);
                kept.set(key, old);
                return old.slot;
            }
            changed = true;
            const host = document.createElement("div");
            host.className = cluster.ids.length > 1 ? "ll-pin-icon ll-pin-icon-group" : "ll-pin-icon";
            const marker = new maplibregl.Marker({ element: host, anchor: "center" }).setLngLat(at).addTo(map);
            const slot = { key, ids: cluster.ids, host };
            kept.set(key, { slot, marker });
            return slot;
        });
        for (const [key, entry] of live) if (!kept.has(key)) entry.marker.remove();
        liveRef.current = kept;
        // Same keys in the same order: no React work at all.
        if (changed || next.some((slot, index) => slotsRef.current[index] !== slot)) {
            slotsRef.current = next;
            setSlots(next);
        }
        lastDrawCenter.current = map.unproject([size.x / 2, size.y / 2]);
        updateFocus(map);
        setNear(zoom >= NEAR_ZOOM);
    }, [updateFocus]);
    // Start-up asks for a redraw several times in one frame (selection, fit, pin data, moveend); draw once.
    const drawMarkers = useCallback(() => {
        if (!drawFrameRef.current) drawFrameRef.current = requestAnimationFrame(drawNow);
    }, [drawNow]);

    // A new selection splits its spot out of any group at once, before the pan finishes.
    useEffect(() => {
        selectedRef.current = selectedId;
        drawMarkers();
    }, [selectedId, drawMarkers]);

    const fitToSpots = useCallback(() => {
        const map = mapRef.current;
        const current = spotsRef.current;
        if (!map) return;
        fitPendingRef.current = false;
        const height = map.getContainer().clientHeight;
        if (current.length > 1) {
            map.fitBounds(boundsOf(fitCore(current.map(lngLat))), { padding: fitPadding(height, bottomInsetRef.current), maxZoom: FIT_MAX_ZOOM, animate: false });
        } else if (current[0]) {
            const bottom = fitPadding(height, bottomInsetRef.current).bottom - 48;
            map.jumpTo({ center: lngLat(current[0]), zoom: SINGLE_PIN_ZOOM });
            map.panBy([0, bottom / 2], { animate: false });
        }
        drawMarkers();
    }, [drawMarkers]);
    const fitRef = useRef(fitToSpots);
    useEffect(() => { fitRef.current = fitToSpots; }, [fitToSpots]);

    // Map event handlers read the latest spots; this effect runs before the ones that use it.
    useEffect(() => { spotsRef.current = spots; }, [spots]);
    useEffect(() => { bottomInsetRef.current = bottomInset; drawMarkers(); }, [bottomInset, drawMarkers]);

    useEffect(() => {
        if (!container.current || mapRef.current) return;
        const first = spotsRef.current[0];
        maplibregl.setWorkerUrl(maplibreWorkerUrl());
        const map = new maplibregl.Map({
            container: container.current,
            style: localleyMapStyle(readMapTokens(container.current)),
            center: first ? lngLat(first) : [126.978, 37.5665],
            zoom: 12,
            maxZoom: 18,
            attributionControl: { compact: true },
            dragRotate: false,
            pitchWithRotate: false,
            touchPitch: false,
            cooperativeGestures: false,
            fadeDuration: prefersReducedMotion() ? 0 : 200,
        });
        map.touchZoomRotate.disableRotation();
        map.keyboard.disableRotation();
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
        map.on("load", () => {
            map.addSource(ROUTE_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
            map.addLayer({
                id: ROUTE_SOURCE, type: "line", source: ROUTE_SOURCE,
                layout: { "line-cap": "round", "line-join": "round" },
                paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": 0.85, "line-dasharray": [2, 2.6] },
            });
            setStyleReady(true);
            setLoadedMap(map);
        });
        mapRef.current = map;
        const resize = new ResizeObserver(() => {
            map.resize();
            // The view can mount before its layout settles; fit once the map has a real height.
            if (fitPendingRef.current && map.getContainer().clientHeight >= MIN_FIT_HEIGHT) fitRef.current();
        });
        resize.observe(container.current);
        return () => {
            resize.disconnect();
            cancelAnimationFrame(drawFrameRef.current);
            drawFrameRef.current = 0;
            for (const entry of liveRef.current.values()) entry.marker.remove();
            liveRef.current = new Map();
            slotsRef.current = [];
            map.remove();
            mapRef.current = null;
            setLoadedMap(null);
        };
    }, []);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        if (map.getContainer().clientHeight >= MIN_FIT_HEIGHT) fitToSpots();
        else fitPendingRef.current = true;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- fitKey stands for spots when it is given.
    }, [fitKey ?? spots, fitToSpots]);
    // New pin data under the same fit key only redraws.
    useEffect(() => { drawMarkers(); }, [spots, drawMarkers]);

    useEffect(() => {
        const source = styleReady ? mapRef.current?.getSource<GeoJSONSource>(ROUTE_SOURCE) : undefined;
        if (!source) return;
        source.setData({
            type: "FeatureCollection",
            features: routes.filter((route) => route.points.length >= 2).map((route) => ({
                type: "Feature",
                properties: { key: route.key, color: route.color },
                // Routes arrive as [lat, lng]; GeoJSON wants [lng, lat].
                geometry: { type: "LineString", coordinates: route.points.map(([lat, lng]) => [lng, lat]) },
            })),
        });
    }, [routes, styleReady]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        const update = () => { drawMarkers(); placeCard(); };
        let focusFrame = 0;
        const follow = () => {
            placeCard();
            if (focusFrame) return;
            focusFrame = requestAnimationFrame(() => {
                focusFrame = 0;
                // Refresh the 60px buffer on long drags so new pins enter before the gesture ends.
                const center = lastDrawCenter.current && map.project(lastDrawCenter.current);
                if (center && Math.hypot(center.x - map.getContainer().clientWidth / 2,
                    center.y - map.getContainer().clientHeight / 2) > 52) drawMarkers();
                updateFocus(map);
            });
        };
        // MapLibre fires moveend after every pan and zoom, and move during both.
        map.on("resize", update);
        map.on("moveend", update);
        map.on("move", follow);
        // Position the card for a new selection on the next frame, not inside the effect body.
        const frame = requestAnimationFrame(placeCard);
        return () => {
            cancelAnimationFrame(frame);
            cancelAnimationFrame(focusFrame);
            map.off("resize", update);
            map.off("moveend", update);
            map.off("move", follow);
        };
    }, [drawMarkers, placeCard, updateFocus]);

    // "My location": one dot marker, moved on each fix; a new fix (a tap) also centres the map above the sheet.
    const userMarker = useRef<Marker | null>(null);
    const userFix = useRef(0);
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !user) return;
        const at: [number, number] = [user.lng, user.lat];
        if (!userMarker.current) {
            const dot = document.createElement("div");
            dot.className = "ll-user-dot";
            const ring = document.createElement("span");
            ring.className = "ll-user-accuracy";
            ring.dataset.testid = "map-user-accuracy";
            dot.append(ring);
            dot.dataset.testid = "map-user-dot";
            dot.setAttribute("role", "img");
            dot.setAttribute("aria-label", "Your location");
            userMarker.current = new maplibregl.Marker({ element: dot, anchor: "center" }).setLngLat(at).addTo(map);
        } else {
            userMarker.current.setLngLat(at);
        }
        // Accuracy ring in real metres: resized on every zoom.
        const dotElement = userMarker.current.getElement();
        const sizeRing = () => {
            const size = accuracyRingPx(user.accuracy ?? 0, user.lat, map.getZoom());
            dotElement.style.setProperty("--ll-accuracy", `${size}px`);
            dotElement.dataset.accuracy = size > 0 ? "shown" : "hidden";
        };
        sizeRing();
        map.on("zoom", sizeRing);
        if (user.fix > 0 && user.fix !== userFix.current) {
            userFix.current = user.fix;
            const height = map.getContainer().clientHeight;
            map.easeTo({ center: at, zoom: Math.max(map.getZoom(), NEAR_ZOOM), padding: fitPadding(height, bottomInsetRef.current),
                animate: !prefersReducedMotion() });
        }
        return () => { map.off("zoom", sizeRing); };
    }, [user]);
    useEffect(() => () => { userMarker.current?.remove(); userMarker.current = null; }, []);

    // Bring the selected pin into the lower part of the map so its card has room above it.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !selected) return;
        const point = map.project(lngLat(selected));
        const size = { x: map.getContainer().clientWidth, y: map.getContainer().clientHeight };
        // Phones show the card at the bottom (CSS below lg), so the pin goes to the middle of the free map above it.
        const bottomCard = window.matchMedia?.("(max-width: 1023px)").matches;
        const target = bottomCard
            ? { x: size.x / 2, y: Math.max(60, (size.y - bottomInsetRef.current - BOTTOM_CARD_PX) / 2) }
            : { x: size.x / 2, y: Math.min(size.y - 40, Math.max(size.y * 0.72, 300)) };
        map.panBy([point.x - target.x, point.y - target.y], { animate: !prefersReducedMotion() });
    }, [selected]);

    const close = useCallback(() => {
        returnFocus.current = selectedId;
        onSelect?.(null);
    }, [onSelect, selectedId]);

    // Tap on the bare map closes the card (phones have no Close button). Pin taps hit their own button, not the canvas.
    useEffect(() => {
        if (!loadedMap || !selectedId) return;
        const onMapClick = (event: { originalEvent?: Event }) => {
            if (event.originalEvent?.target === loadedMap.getCanvas()) close();
        };
        loadedMap.on("click", onMapClick);
        return () => { loadedMap.off("click", onMapClick); };
    }, [loadedMap, selectedId, close]);

    useEffect(() => {
        const id = returnFocus.current;
        if (!id) return;
        // After the pan back the spot can sit inside a group pin; focus that group, never the page body.
        const root = container.current?.parentElement;
        const pin = root?.querySelector<HTMLButtonElement>(`[data-pin-id="${CSS.escape(id)}"]`)
            ?? root?.querySelector<HTMLButtonElement>(`[data-pin-ids~="${CSS.escape(id)}"]`);
        if (pin) {
            pin.focus();
            returnFocus.current = null;
        }
    }, [slots, selectedId]);

    const zoomInto = (ids: string[]) => {
        const map = mapRef.current;
        if (!map) return;
        const center = map.getCenter();
        const bounds = boundsOf(ids.map((id) => {
            const spot = byId.get(id);
            return spot ? lngLat(spot) : [center.lng, center.lat];
        }));
        map.fitBounds(bounds, { padding: 64, maxZoom: Math.min(map.getZoom() + 3, 17), animate: !prefersReducedMotion() });
    };

    // A docked dot opens its place like a pin; the selection pan brings it into view.
    const pickDocked = (spot: PinSpot) => {
        if (onSelect) return onSelect(spot.id);
        mapRef.current?.easeTo({ center: lngLat(spot), animate: !prefersReducedMotion() });
    };

    return (
        <div className="relative h-full w-full">
            <div ref={container} className="ll-pin-map h-full w-full" data-zoom-band={near ? "near" : "far"}
                data-card-open={selected ? "" : undefined} style={{ minHeight: "300px" }} />
            {slots.map((slot) => {
                if (slot.ids.length > 1) {
                    // A group is a stack of photo dots (its first places) with a count badge, as in the reference.
                    const lead = byId.get(slot.ids[0]);
                    const behind = slot.ids.slice(1, 3).flatMap((id) => byId.get(id) ?? []);
                    return createPortal(
                        <button type="button" className="ll-pin ll-pin-group" data-pin-ids={slot.ids.join(" ")} data-tone={lead ? pinTone(lead.category) : "other"}
                            aria-label={`${slot.ids.length} spots here. Zoom in`} onClick={() => zoomInto(slot.ids)}>
                            {behind.map((spot, index) => (
                                <span key={spot.id} className="ll-pin-stack" data-depth={index + 1} data-tone={pinTone(spot.category)}>
                                    <PinFace spot={spot} />
                                </span>
                            ))}
                            {lead && <PinFace spot={lead} />}
                            <span className="ll-pin-count" aria-hidden="true">{slot.ids.length}</span>
                        </button>, slot.host, slot.key);
                }
                const spot = byId.get(slot.ids[0]);
                return spot ? createPortal(
                    <PinButton spot={spot} selected={spot.id === selectedId} onSelect={onSelect ? () => onSelect(spot.id) : undefined} />,
                    slot.host, slot.key) : null;
            })}
            <EdgeDockLayer map={loadedMap} spots={dockSpots ?? spots} bottomInset={bottomInset}
                renderFace={(spot) => <PinFace spot={spot} />} onPick={pickDocked} />
            {selected && cardPoint && (
                <PinCard key={selected.id} spot={selected} point={cardPoint} titleId={titleId} onClose={close} user={user} />
            )}
        </div>
    );
}

function lngLat(spot: Pick<PinSpot, "location">): [number, number] {
    return [spot.location.lng, spot.location.lat];
}

function boundsOf(points: LngLatLike[]): maplibregl.LngLatBounds {
    const bounds = new maplibregl.LngLatBounds();
    for (const point of points) bounds.extend(point);
    return bounds;
}

/**
 * Points for the first fit: drop the few far outliers (a mis-geocoded spot 300 km away) so a city map opens on the
 * city. Keeps every point unless at most 10 % lie beyond max(3 x the 80th-percentile distance, 25 km) from the median.
 */
export function fitCore(points: [number, number][]): [number, number][] {
    if (points.length < 8) return points;
    const mid = (values: number[]) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const lng0 = mid(points.map((p) => p[0]));
    const lat0 = mid(points.map((p) => p[1]));
    const kx = 111 * Math.cos((lat0 * Math.PI) / 180);
    const km = points.map(([lng, lat]) => Math.hypot((lng - lng0) * kx, (lat - lat0) * 111));
    const p80 = km.slice().sort((a, b) => a - b)[Math.floor(km.length * 0.8)];
    const limit = Math.max(3 * p80, 25);
    const core = points.filter((_, index) => km[index] <= limit);
    return core.length >= points.length * 0.9 ? core : points;
}

/** Fit padding with room for a bottom overlay; capped so a short map still keeps a usable box. */
export function fitPadding(height: number, bottomInset: number, topInset = floatingTopInset()) {
    const top = 48 + Math.max(0, Math.min(topInset, height / 3));
    const bottom = 48 + Math.max(0, Math.min(bottomInset, height - top - 48 - 120));
    return { top, right: 48, bottom, left: 48 };
}

/** Height of the search + chips that float over the phone map (set by the spots explorer; 0 elsewhere). */
function floatingTopInset(): number {
    if (typeof document === "undefined") return 0;
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ll-map-filters-height")) || 0;
}

// Copied to public/ by scripts/copy-maplibre-worker.mjs; the bundled default URL points at a missing chunk.
export function maplibreWorkerUrl(): string {
    return `/vendor/maplibre-gl-worker-${maplibregl.getVersion()}.mjs`;
}

function prefersReducedMotion(): boolean {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

function pinPhotos(spot: PinSpot) {
    return getDirectVenuePhotos(cardSpotPhotos({ ownPhoto: spot.ownPhoto, photos: spot.photos, googlePlaceId: spot.googlePlaceId }));
}

function pinPhoto(spot: PinSpot): string | undefined {
    return pinPhotos(spot)[0]?.url;
}

export function PinFace({ spot }: { spot: PinSpot }) {
    const Icon = TONE_ICONS[pinTone(spot.category)];
    const card = pinPhoto(spot);
    const photo = card ? spotPhotoPinPath(card) : undefined;
    const [failed, setFailed] = useState<string | null>(null);
    return (
        <span className="ll-pin-face" aria-hidden="true">
            {photo && failed !== photo
                // eslint-disable-next-line @next/next/no-img-element -- map marker portal; small thumbnail, lazy.
                ? <img src={photo} alt="" loading="lazy" decoding="async" width={44} height={44} onError={() => setFailed(photo)} />
                : <Icon className="h-[18px] w-[18px]" />}
        </span>
    );
}

function PinButton({ spot, selected, onSelect }: { spot: PinSpot; selected: boolean; onSelect?: () => void }) {
    const tone = pinTone(spot.category);
    const face = (
        <>
            <PinFace spot={spot} />
            <span className="ll-pin-chip" aria-hidden="true">{spot.category}</span>
            {spot.stop && (
                <span className="ll-pin-stop" aria-hidden="true" style={{ backgroundColor: spot.stop.color }}>{spot.stop.label}</span>
            )}
        </>
    );
    const label = `${spot.stop ? `${spot.stop.ariaPrefix}: ` : ""}${spot.name}, ${spot.category}`;
    if (!onSelect) {
        return <span className="ll-pin" role="img" data-tone={tone} data-pin-id={spot.id} aria-label={label}>{face}</span>;
    }
    return (
        <button type="button" className="ll-pin" data-tone={tone} data-pin-id={spot.id} data-selected={selected || undefined}
            aria-label={label} aria-pressed={selected} onClick={onSelect}>
            {face}
        </button>
    );
}

/** Spot page chat anchor (app/spots/[id]/page.tsx wraps LazySpotRoom in #chat); only for catalog spot pages. */
export function spotChatHref(href: string | null): string | null {
    return href && /^\/spots\/[^/?#]+$/.test(href) ? `${href}#chat` : null;
}

/** Full spot id for the room. On the spots map, spot.id is a shortened pin key; only the href carries the real id. */
export function spotRoomId(href: string | null): string | null {
    return spotChatHref(href) ? decodeURIComponent(href!.slice("/spots/".length)) : null;
}

/** Card flip (Push FC1): the card turns to its edge, swaps face, turns back. Reduced motion: a crossfade. */
const FLIP_HALF_MS = 170;
type FlipPhase = "idle" | "out" | "in";

export function PinCard({ spot, point, titleId, onClose, user }: {
    spot: PinSpot; point: { x: number; y: number }; titleId: string; onClose: () => void; user?: GeoPoint | null;
}) {
    const card = useRef<HTMLDivElement>(null);
    // Second step of the pin -> card -> detail morph: the card grows to fill the map in place.
    const [expanded, setExpanded] = useState(false);
    // The back face belongs to one spot: another pin (or a reopened card) always starts on the front.
    const [backFor, setBackFor] = useState<string | null>(null);
    const back = backFor === spot.id;
    const [phase, setPhase] = useState<FlipPhase>("idle");
    const target = useRef<string | null>(null);
    const focusAfterFlip = useRef<"back" | "front" | null>(null);
    const detailsId = useId();
    const tone = pinTone(spot.category);
    const Icon = TONE_ICONS[tone];
    const photo = pinPhoto(spot);
    const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
    const area = spot.meta || spot.areaName || spot.cityName;
    const href = spot.href === undefined ? `/spots/${spot.id}` : spot.href;
    const chatHref = spotChatHref(href);
    const roomId = spotRoomId(href);
    // Chat opens over the map (Nils 2026-12-10), not on the spot page: the visitor keeps the map and the card.
    const [chatOpen, setChatOpen] = useState(false);
    const hasCoords = Number.isFinite(spot.location?.lat) && Number.isFinite(spot.location?.lng);
    const away = user && hasCoords ? formatDistance(distanceMeters(user, spot.location)) : null;
    const directions = hasCoords ? buildSpotDirectionsUrl({ name: spot.name, address: spot.location.address || "",
        lat: spot.location.lat, lng: spot.location.lng, googlePlaceId: spot.googlePlaceId }) : null;
    const tips = (spot.tips || []).filter((tip) => typeof tip === "string" && tip.trim()).slice(0, 3);
    const scoreLabel = spot.localleyScore !== undefined ? SCORE_LABELS[spot.localleyScore] : undefined;
    // Photo strip for the expanded card: the venue's other first-party photos.
    const strip = pinPhotos(spot).slice(1, 4).map((item) => item.url);
    useEffect(() => { card.current?.focus(); }, [spot.id]);

    const swapFace = useCallback(() => {
        setBackFor(target.current);
        setPhase((current) => (current === "out" ? "in" : current));
    }, []);
    const flip = (toBack: boolean) => {
        target.current = toBack ? spot.id : null;
        focusAfterFlip.current = toBack ? "back" : "front";
        setExpanded(false);
        setPhase("out");
    };
    // animationend drives the flip; the timer finishes it when no animation runs (hidden tab, no CSS).
    useEffect(() => {
        if (phase === "idle") return;
        const timer = window.setTimeout(() => (phase === "out" ? swapFace() : setPhase("idle")), FLIP_HALF_MS + 120);
        return () => window.clearTimeout(timer);
    }, [phase, swapFace]);
    useEffect(() => {
        const want = focusAfterFlip.current;
        if (!want || phase === "out") return;
        focusAfterFlip.current = null;
        card.current?.querySelector<HTMLElement>(want === "back" ? "[data-flip-back]" : "[data-flip-details]")?.focus();
    }, [back, phase]);

    // Phones: the compact bottom card closes with a downward swipe (no extra Close button there).
    const swipeStart = useRef<number | null>(null);
    const round = "inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-raised text-foreground";
    return (<>
        <div ref={card} role="dialog" aria-modal="false" aria-labelledby={titleId} tabIndex={-1}
            className="ll-pin-card" data-tone={tone} data-expanded={expanded || undefined}
            data-face={back ? "back" : "front"} data-flip={phase === "idle" ? undefined : phase}
            style={{ left: `clamp(150px, ${point.x}px, calc(100% - 150px))`, top: point.y - CARD_OFFSET_PX }}
            onAnimationEnd={(event) => {
                // Only the card's own animation; while a flip runs, its keyframes replace the open "pop".
                if (event.target !== event.currentTarget) return;
                if (phase === "out") swapFace();
                else if (phase === "in") setPhase("idle");
            }}
            onPointerDown={(event) => { swipeStart.current = expanded ? null : event.clientY; }}
            onPointerUp={(event) => {
                const start = swipeStart.current;
                swipeStart.current = null;
                if (start !== null && event.clientY - start >= SWIPE_CLOSE_PX) onClose();
            }}
            onPointerCancel={() => { swipeStart.current = null; }}
            onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.stopPropagation();
                // Escape steps back one level: detail -> card -> closed; the back face turns to the front first.
                if (back) flip(false);
                else if (expanded) setExpanded(false);
                else onClose();
            }}>
            {!back && photo && failedPhoto !== photo && (
                <div className="ll-pin-card-media">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the same photo its card shows. */}
                    <img src={photo} alt="" loading="lazy" decoding="async" onError={() => setFailedPhoto(photo)} />
                </div>
            )}
            <div className="ll-pin-card-body space-y-1.5 p-4">
                {back ? (
                    <>
                        <div className="flex items-start gap-2">
                            <h3 id={titleId} className="min-w-0 flex-1 pt-2.5 text-[17px] font-semibold leading-snug">{spot.name}</h3>
                            <button type="button" onClick={() => flip(false)} aria-label="Back to spot card" data-flip-back=""
                                className={round}>
                                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </div>
                        {spot.description && (
                            <p className="line-clamp-2 text-sm leading-relaxed text-foreground" data-testid="pin-card-back-description">
                                {spot.description}
                            </p>
                        )}
                        <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
                            <span className="ll-pin-card-dot" aria-hidden="true"><Icon className="h-3 w-3" /></span>
                            <span className="text-foreground">{spot.category}</span>
                            {area && <span>· {area}</span>}
                            {scoreLabel && <span>· {scoreLabel}</span>}
                        </p>
                        {spot.bestTime && (
                            <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground" data-testid="pin-card-best-time">
                                <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span className="truncate">Best time: {spot.bestTime}</span>
                            </p>
                        )}
                    </>
                ) : (
                    <>
                        <h3 id={titleId} className="text-[17px] font-semibold leading-snug">{spot.name}</h3>
                        {area && <p className="truncate text-[13px] text-muted-foreground">{area}</p>}
                        <p className="flex items-center gap-1.5 text-[13px] text-foreground">
                            <span className="ll-pin-card-dot" aria-hidden="true"><Icon className="h-3 w-3" /></span>
                            <span>{spot.category}</span>
                            {scoreLabel && <span className="text-muted-foreground">· {scoreLabel}</span>}
                            {away && <span className="text-muted-foreground" data-testid="pin-card-distance">· {away} away</span>}
                        </p>
                        {spot.description && (
                            <p className={expanded ? "pt-1 text-sm leading-relaxed" : "ll-pin-card-wide line-clamp-2 pt-1 text-sm leading-relaxed text-muted-foreground"}>
                                {spot.description}
                            </p>
                        )}
                        {expanded && (
                            <div id={detailsId} className="space-y-3 pt-1 text-sm">
                                {strip.length > 0 && (
                                    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
                                        {strip.map((url) => (
                                            // eslint-disable-next-line @next/next/no-img-element -- first-party venue photos, lazy.
                                            <img key={url} src={url} alt="" loading="lazy" decoding="async"
                                                className="h-24 w-36 shrink-0 rounded-xl object-cover" />
                                        ))}
                                    </div>
                                )}
                                {spot.location?.address && <p className="text-muted-foreground">{spot.location.address}</p>}
                                {spot.bestTime && <p className="text-muted-foreground">Best time: {spot.bestTime}</p>}
                                {tips.length > 0 && (
                                    <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                                        {tips.map((tip) => <li key={tip}>{tip}</li>)}
                                    </ul>
                                )}
                            </div>
                        )}
                        <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} aria-controls={detailsId}
                            className={expanded ? "min-h-11 text-sm font-medium text-primary" : "ll-pin-card-wide min-h-11 text-sm font-medium text-primary"}>
                            {expanded ? "Show less" : "More about this spot"}
                        </button>
                    </>
                )}
                {/* One instance for both faces: its single GET runs when the card opens, never on a flip. */}
                <HereNow spotId={roomId ?? spot.id} spot={hasCoords ? spot.location : null} user={user} />
                {back ? (
                    href ? (
                        <div className="flex pt-1">
                            <Link href={href} prefetch={false} data-testid="pin-card-open-spot"
                                className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground">
                                Open spot page
                                <ArrowRight className="h-4 w-4" aria-hidden="true" />
                            </Link>
                        </div>
                    ) : null
                ) : (
                    <div className="flex items-center gap-2 pt-1">
                        <button type="button" onClick={() => flip(true)} data-flip-details=""
                            className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground">
                            Details
                        </button>
                        {directions && (
                            <a href={directions} target="_blank" rel="noopener noreferrer" data-testid="pin-card-directions"
                                aria-label="Directions" className={round}>
                                <MapIcon className="h-5 w-5" aria-hidden="true" />
                            </a>
                        )}
                        {chatHref && (
                            <button type="button" onClick={() => setChatOpen(true)} data-testid="pin-card-chat" aria-label="Chat"
                                aria-haspopup="dialog" className={round}>
                                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                            </button>
                        )}
                        <button type="button" onClick={onClose} aria-label="Close spot card"
                            className={`ll-pin-card-wide ${round}`}>
                            <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                    </div>
                )}
            </div>
        </div>
        {/* Sibling, not child: the sheet's portal events must not reach the card's swipe and key handlers. */}
        {roomId && <SpotRoomSheet spotId={roomId} spotName={spot.name} open={chatOpen} onClose={() => setChatOpen(false)} />}
    </>
    );
}
