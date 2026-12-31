import assert from "node:assert/strict";
import { test } from "node:test";
import { boundView, notifyAlbumChange, photoSource, resolveAlbum, swiped, watchAlbum, zoomView } from "../src/lib/photoWall.ts";
import { calendarDates, monthAfter, monthCursor, withinMonth } from "../src/lib/time.ts";

test("album invalidation reaches active views only and carries no content", () => {
  const old = globalThis.window;
  globalThis.window = new EventTarget();
  try {
    const seen = [];
    const stop = watchAlbum((...args) => seen.push(args));
    notifyAlbumChange();
    stop();
    notifyAlbumChange();
    assert.deepEqual(seen, [[]]);
  } finally { globalThis.window = old; }
});

test("gallery uses a stable cursor and rejects a repeated or wrong month's response", () => {
  const item = { id: "pic_A", event_id: "evt_1", made_by: "owner", occurred_at: "2026-06-12T10:00:00Z", alt: "书桌" };
  const page = { month: "2026-06", months: ["2026-06"], items: [item], more: true, next: 40 };
  assert.equal(resolveAlbum(page, "", 0).items.length, 1);
  assert.throws(() => resolveAlbum(page, "2026-07", 0));
  assert.throws(() => resolveAlbum(page, "2026-06", 40));
  assert.throws(() => resolveAlbum({ ...page, items: [{ ...item, made_by: "group" }] }, "", 0));
  assert.throws(() => resolveAlbum({ ...page, items: [{ ...item, id: "../pic_A" }] }, "", 0));
  assert.equal(photoSource(item, "青禾"), "你的照片");
  assert.equal(photoSource({ ...item, made_by: "soul" }, "青禾"), "青禾的画作");
});

test("pinch and drag stay inside the image and only unzoomed horizontal swipes turn pages", () => {
  const box = { width: 300, height: 200 };
  const still = { scale: 1, x: 0, y: 0 };
  const zoom = zoomView(still, 2, box, { x: 40, y: -10 });
  assert.deepEqual(zoom, { scale: 2, x: -40, y: 10 });
  assert.deepEqual(boundView({ x: 510, y: -800, scale: 2 }, box), { x: 150, y: -100, scale: 2 });
  assert.equal(zoomView(still, 20, box).scale, 4);
  assert.deepEqual(zoomView(zoom, 0, box), still);
  assert.equal(swiped(1, -90, 20), 1);
  assert.equal(swiped(1, 75, 5), -1);
  assert.equal(swiped(2, 75, 5), 0);
  assert.equal(swiped(1, -90, 100), 0);
  assert.equal(swiped(1, 8, 5), 0);
});

test("timeline month filtering keeps calendar-only dates local and stops before earlier records", () => {
  assert.equal(monthAfter("2026-12", 1), "2027-01");
  assert.equal(monthAfter("2027-01", -1), "2026-12");
  assert.equal(monthCursor(""), "");
  const after = monthCursor("2026-02");
  assert.ok(+after.split("|")[0] >= +new Date(2026, 2, 1));
  const events = ["2026-03-01", "2026-02-28", new Date(2026, 1, 1).toISOString(), "2026-01-31"];
  const items = events.map(at => ({ at }));
  const page = withinMonth({ items, next: Date.UTC(2026, 0, 24) + "|old" }, "2026-02");
  assert.deepEqual(page.items.map(i => i.at), events.slice(1, 3));
  assert.equal(page.next, null);
  assert.equal(withinMonth({ items, next: after }, "").items.length, 4);
});

test("a monthly anniversary observes leap days, first year, and one-time dates", () => {
  const annual = { id: "one", day: 29, month: 2, year: 2024, yearly: true, title: "相识" };
  const dates = [annual, { ...annual, id: "past", yearly: false }, { ...annual, id: "later", year: 2030 }];
  assert.deepEqual(calendarDates(dates, "2026-02").map(d => [d.id, d.next_on, d.turns]), [["one", "2026-02-28", 2]]);
  assert.equal(calendarDates(dates, "2024-02").length, 2);
  assert.equal(calendarDates(dates, "2028-02")[0].next_on, "2028-02-29");
  assert.deepEqual(calendarDates(dates, ""), []);
});

test("zoomed short pictures remain centred instead of exposing the edge of the canvas", () => {
  const box = { width: 260, height: 260, frameWidth: 366, frameHeight: 680 };
  assert.deepEqual(boundView({ scale: 2, x: 115, y: -115 }, box), { scale: 2, x: 77, y: 0 });
});
