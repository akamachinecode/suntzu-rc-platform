"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type { Place, RcEvent } from "@workspace/shared";
import {
  LngLatBounds,
  Map as MapLibre,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
} from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { canDrawMaps, MAP_UNAVAILABLE, MapUnavailable } from "@/components/map-unavailable";
import { DISCIPLINE_COLORS, formatWhen, formatWhere } from "@/lib/events";

// MapLibre draws tiles in a web worker it finds next to its own file, which a bundler moves.
// Pointing at the worker this way makes the bundler ship it as a file of its own.
setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

// Vector map of Florida with a pin per event and a small dot per field or track.
// Base map: OpenFreeMap (free, no key, OpenStreetMap data; MapLibre shows the attribution).
const STYLE = "https://tiles.openfreemap.org/styles/positron";
const FLORIDA: [number, number] = [-81.7, 27.9];

export interface MapEvent {
  event: RcEvent;
  position: [number, number]; // [longitude, latitude]
}

/** A link inside a popup, built with DOM calls so event text can never become HTML. */
function popupContent(title: string, lines: string[], href?: string): HTMLElement {
  const root = document.createElement("div");
  root.className = "font-sans text-sm text-foreground";
  const heading = document.createElement(href ? "a" : "p");
  heading.className = "block text-base font-bold underline-offset-4 hover:underline";
  heading.textContent = title;
  if (href && heading instanceof HTMLAnchorElement) heading.href = href;
  root.append(heading);
  for (const line of lines) {
    const text = document.createElement("p");
    text.className = "mt-1 text-muted-foreground";
    text.textContent = line;
    root.append(text);
  }
  return root;
}

export function EventsMap({
  events,
  places = [],
  origin,
  className,
  label = "Map of upcoming RC events in Florida",
}: {
  events: MapEvent[];
  places?: Place[];
  origin?: [number, number];
  className?: string;
  label?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const markers = useRef<Marker[]>([]);
  // Checked once: the map is only ever drawn in the browser (next/dynamic with ssr: false).
  const [drawable] = useState(canDrawMaps);

  useEffect(() => {
    if (!container.current || !drawable) return;
    let instance: MapLibre;
    try {
      instance = new MapLibre({
        container: container.current,
        style: STYLE,
        center: FLORIDA,
        zoom: 5.4,
        // Two fingers to move on phones, Ctrl/⌘ + scroll on computers: the page keeps scrolling.
        cooperativeGestures: true,
        attributionControl: { compact: true },
      });
    } catch {
      container.current.textContent = MAP_UNAVAILABLE;
      return;
    }
    instance.addControl(new NavigationControl({ showCompass: false }), "top-right");
    map.current = instance;
    return () => {
      instance.remove();
      map.current = null;
    };
  }, [drawable]);

  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    for (const marker of markers.current) marker.remove();
    markers.current = [];
    const bounds = new LngLatBounds();

    for (const place of places) {
      if (place.latitude == null || place.longitude == null) continue;
      const dot = document.createElement("div");
      // A pointer shortcut only: the list beside the map has every one of them, as links, for the keyboard
      // and screen readers (docs/DECISIONS.md, 2026-12-20). Out of the tab order and the accessibility tree,
      // so a cluster of pins isn't dozens of tab stops; the 44 px area drawn by ::before stays for thumbs.
      dot.tabIndex = -1;
      dot.setAttribute("aria-hidden", "true");
      dot.title = [place.name, place.city].filter(Boolean).join(", ");
      // Small dots with a 44 px target around them, so a thumb can hit them.
      dot.className =
        "relative size-3 cursor-pointer rounded-full border-2 border-foreground bg-panel before:absolute before:-inset-4 before:rounded-full before:content-['']";
      markers.current.push(
        new Marker({ element: dot })
          .setLngLat([place.longitude, place.latitude])
          .setPopup(
            new Popup({ offset: 10, closeButton: false }).setDOMContent(
              popupContent(place.name, [
                [place.kind === "car-track" ? "Car track" : "Flying field", place.city]
                  .filter(Boolean)
                  .join(" · "),
              ]),
            ),
          )
          .addTo(instance),
      );
    }

    for (const { event, position } of events) {
      // A pointer shortcut, like the dots above: each event is also in the list, as a link.
      const pin = document.createElement("div");
      pin.tabIndex = -1;
      pin.setAttribute("aria-hidden", "true");
      pin.title = `${event.name}, ${formatWhen(event)}`;
      pin.className = `relative size-6 cursor-pointer rounded-full border-2 border-foreground shadow-hard-sm before:absolute before:-inset-2.5 before:rounded-full before:content-[''] ${DISCIPLINE_COLORS[event.discipline]}`;
      markers.current.push(
        new Marker({ element: pin })
          .setLngLat(position)
          .setPopup(
            new Popup({ offset: 16, closeButton: false }).setDOMContent(
              popupContent(
                event.name,
                [formatWhen(event), formatWhere(event)],
                `/events/${event.slug}`,
              ),
            ),
          )
          .addTo(instance),
      );
      bounds.extend(position);
    }

    if (origin) {
      const you = document.createElement("div");
      you.className =
        "size-4 rounded-full border-2 border-panel bg-foreground ring-4 ring-foreground/20";
      you.setAttribute("role", "img");
      you.setAttribute("aria-label", "You are here");
      markers.current.push(new Marker({ element: you }).setLngLat(origin).addTo(instance));
      bounds.extend(origin);
    }

    if (!bounds.isEmpty()) {
      instance.fitBounds(bounds, { padding: 60, maxZoom: 10, duration: 600 });
    }
  }, [events, places, origin]);

  if (!drawable) return <MapUnavailable />;

  return (
    <div
      ref={container}
      role="region"
      aria-label={label}
      className={
        className ??
        "h-[26rem] w-full overflow-hidden rounded-xl border-2 border-foreground shadow-hard"
      }
    />
  );
}
