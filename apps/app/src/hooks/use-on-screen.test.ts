import { describe, expect, it } from "vitest";
import { onScreenFrom } from "./use-on-screen";

const entries = (...states: boolean[]) => states.map((isIntersecting) => ({ isIntersecting }));

describe("useOnScreen", () => {
  it("follows the newest entry when the browser hands over several at once", () => {
    // Scrolled into view and out again before the observer ran: it's off screen now.
    expect(onScreenFrom(entries(true, false))).toBe(false);
    expect(onScreenFrom(entries(false, true))).toBe(true);
    expect(onScreenFrom(entries(true))).toBe(true);
    expect(onScreenFrom([])).toBeUndefined();
  });

  it("with once, any entry on screen counts, and none changes nothing", () => {
    expect(onScreenFrom(entries(true, false), true)).toBe(true);
    expect(onScreenFrom(entries(false, false), true)).toBeUndefined();
  });
});
