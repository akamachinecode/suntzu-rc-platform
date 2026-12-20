import { type RefObject, useEffect, useState } from "react";

// Whether an element is on screen, for things that change as the page scrolls: a floating button that
// hides over the footer, a section that loads when it comes into view, an animation that starts once.
//
// Use this instead of an IntersectionObserver of your own. The browser can hand the observer several
// entries for one element at once, oldest first (a fast scroll, a busy computer, CI), and the usual
// `([entry]) => setVisible(entry.isIntersecting)` keeps the oldest: the button stays shown over the
// footer. `pnpm lint` stops that pattern.
//
//   const ref = useRef<HTMLDivElement>(null);
//   const onScreen = useOnScreen(ref);                   // follows the element in and out
//   const seen = useOnScreen(ref, { once: true });       // true from the first time it shows, for good

type Options = {
  /** Stay true after the element first shows (load once, animate once). */
  once?: boolean;
  /** Grows or shrinks the screen's edges, as in CSS: "200px" starts 200px before it comes into view. */
  rootMargin?: string;
  /** How much of the element must show, from 0 (a pixel) to 1 (all of it). */
  threshold?: number;
};

/**
 * What a batch of entries for one element says: on screen or not, from the newest entry; with `once`,
 * whether any of them was on screen (undefined: nothing changes).
 */
export function onScreenFrom(
  entries: readonly Pick<IntersectionObserverEntry, "isIntersecting">[],
  once = false,
): boolean | undefined {
  if (once) return entries.some((entry) => entry.isIntersecting) || undefined;
  return entries.at(-1)?.isIntersecting;
}

export function useOnScreen(
  ref: RefObject<Element | null>,
  { once = false, rootMargin, threshold }: Options = {},
): boolean {
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const next = onScreenFrom(entries, once);
        if (next === undefined) return;
        setOnScreen(next);
        if (once && next) observer.disconnect();
      },
      { rootMargin, threshold },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, once, rootMargin, threshold]);
  return onScreen;
}
