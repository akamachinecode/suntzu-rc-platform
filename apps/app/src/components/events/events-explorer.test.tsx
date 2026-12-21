import type { RcEvent } from "@workspace/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EventsExplorer } from "./events-explorer";

// docs/bits/events.list.md: "Beginners welcome" is only offered when an event in the list is marked
// so. A unit test because the end-to-end tests share one calendar, where some event always is.
const event = (slug: string, beginnerFriendly: boolean) =>
  ({
    slug,
    name: `Event ${slug}`,
    kind: "fly-in",
    discipline: "air",
    startDate: "2027-01-09",
    status: "scheduled",
    sanctions: [],
    beginnerFriendly,
  }) as unknown as RcEvent;

const page = (events: RcEvent[], beginners?: boolean) =>
  renderToStaticMarkup(
    <EventsExplorer events={events} places={[]} today="2027-01-01" initial={{ beginners }} />,
  );

describe("events.list: beginners welcome", () => {
  it("isn't offered while no event is marked, and a link with ?beginners=1 shows them all", () => {
    const html = page([event("one", false), event("two", false)], true);
    expect(html).not.toContain("Beginners welcome");
    expect(html).toContain("Event one");
    expect(html).toContain("Event two");
  });

  it("is offered once an event is marked, and then narrows the list", () => {
    const events = [event("one", true), event("two", false)];
    expect(page(events)).toContain("Beginners welcome");
    const narrowed = page(events, true);
    expect(narrowed).toContain("Event one");
    expect(narrowed).not.toContain("Event two");
  });
});
