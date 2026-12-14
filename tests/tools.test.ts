import { test } from "node:test";
import assert from "node:assert/strict";
import {
  get_price, price_change, event_window, what_if_bought, list_events,
  holdingStats, absPercentile, DATA_RANGE,
} from "../src/tools.ts";

const any = (x: unknown) => x as any;

// ---------- pure maths on tiny hand-made series ----------

test("holdingStats: drawdown, underwater days, return", () => {
  // entry 100 -> rises to 120 -> falls to 90 -> ends 110
  const s = holdingStats([100, 120, 90, 95, 110], ["d0", "d1", "d2", "d3", "d4"]);
  assert.equal(s.profit_per_bbl_usd, 10);
  assert.equal(s.return_pct, 10);
  assert.equal(s.max_drawdown_pct, -25);          // 120 -> 90
  assert.equal(s.max_drawdown_peak_date, "d1");
  assert.equal(s.max_drawdown_trough_date, "d2");
  assert.equal(s.trading_days_underwater, 2);     // 90 and 95 are below 100
  assert.equal(s.trading_days_held, 4);
});

test("holdingStats: straight-up series has zero drawdown", () => {
  const s = holdingStats([10, 11, 12], ["a", "b", "c"]);
  assert.equal(s.max_drawdown_pct, 0);
  assert.equal(s.trading_days_underwater, 0);
});

test("absPercentile counts strictly smaller absolute moves", () => {
  assert.equal(absPercentile(3, [1, -2, 3, -4]), 50);   // |1|,|−2| < 3
  assert.equal(absPercentile(-5, [1, -2, 3, -4]), 100);
});

// ---------- get_price ----------

test("get_price: known value from EIA (Brent spot $9.12 on 2020-04-21)", () => {
  const r = any(get_price("2020-04-21"));
  assert.equal(r.price_usd_per_bbl, 9.12);
  assert.equal(r.was_trading_day, true);
  assert.equal(r.source, "Brent spot (EIA via FRED)");
  assert.ok(r.as_of);
});

test("get_price: weekend uses nearest prior trading day and says so", () => {
  const r = any(get_price("2020-04-25")); // Saturday
  assert.equal(r.price_date, "2020-04-24");
  assert.equal(r.was_trading_day, false);
  assert.match(r.note, /not a trading day/);
});

test("get_price: out-of-range and invalid dates return errors, not numbers", () => {
  assert.match(any(get_price("1980-01-01")).error, /before the data starts/);
  assert.match(any(get_price("2099-01-01")).error, /after the latest/);
  assert.match(any(get_price("2020-02-30")).error, /not a valid date/);
  assert.equal(any(get_price("1980-01-01")).price_usd_per_bbl, undefined);
});

test("get_price: 'latest' returns the as-of date", () => {
  const r = any(get_price("latest"));
  assert.equal(r.price_date, DATA_RANGE.last);
  assert.equal(r.price_date, r.as_of);
});

// ---------- price_change ----------

test("price_change: consistent with get_price", () => {
  const r = any(price_change("2022-02-23", "2022-03-08"));
  const p0 = any(get_price("2022-02-23")).price_usd_per_bbl;
  const p1 = any(get_price("2022-03-08")).price_usd_per_bbl;
  assert.equal(r.change_usd, Math.round((p1 - p0) * 100) / 100);
  assert.equal(r.change_pct, Math.round((p1 / p0 - 1) * 10000) / 100);
});

test("price_change: reversed or same dates are errors", () => {
  assert.ok(any(price_change("2022-03-08", "2022-02-23")).error);
  assert.ok(any(price_change("2020-04-25", "2020-04-24")).error); // both resolve to the same day
});

// ---------- event_window ----------

test("event_window: base is the trading day before the event", () => {
  const r = any(event_window("russia_ukraine_2022"));
  assert.equal(r.event.id, "russia_ukraine_2022");
  assert.equal(r.base_date, "2022-02-23");
  assert.equal(r.windows[0].trading_days, 1);
  assert.equal(r.windows[0].end_date, "2022-02-24");
  for (const w of r.windows) assert.ok(w.abs_move_percentile >= 0 && w.abs_move_percentile <= 100);
});

test("event_window: weekend event starts from Friday's close", () => {
  const r = any(event_window("us_strikes_iran_2025")); // Saturday 2025-06-21
  assert.equal(r.base_date, "2025-06-20");
  assert.equal(r.windows[0].end_date, "2025-06-23");
});

test("event_window: unknown event and bad windows are errors", () => {
  assert.match(any(event_window("moon_landing")).error, /not an event id/);
  assert.ok(any(event_window("2020-03-06", [0])).error);
  assert.ok(any(event_window("1970-01-01")).error);
});

// ---------- what_if_bought ----------

test("what_if_bought: single date is consistent with price_change", () => {
  const w = any(what_if_bought("2020-04-21", "2022-02-23"));
  const c = any(price_change("2020-04-21", "2022-02-23"));
  assert.equal(w.return_pct, c.change_pct);
  assert.equal(w.profit_per_bbl_usd, c.change_usd);
  assert.ok(w.max_drawdown_pct <= 0);
});

test("what_if_bought: named period gives trough and average entries", () => {
  const r = any(what_if_bought("crash_2014_16", "latest"));
  const t = r.trough_entry, a = r.average_entry;
  assert.ok(t.entry_date >= "2014-06-19" && t.entry_date <= "2016-01-20");
  assert.ok(t.entry_price <= a.avg_entry_price);      // the trough can't be above the average
  assert.equal(r.exit_date, DATA_RANGE.last);
  assert.ok(t.max_drawdown_pct <= 0);
});

test("what_if_bought: COVID period trough is the EIA low of $9.12", () => {
  const r = any(what_if_bought("covid_crash_2020", "2021-04-21"));
  assert.equal(r.trough_entry.entry_date, "2020-04-21");
  assert.equal(r.trough_entry.entry_price, 9.12);
});

test("what_if_bought: errors for unknown period and exit before entry", () => {
  assert.ok(any(what_if_bought("dotcom_bubble")).error);
  assert.ok(any(what_if_bought("2022-01-01", "2021-01-01")).error);
});

// ---------- list_events ----------

test("list_events: every event has date, label and source", () => {
  const r = any(list_events());
  assert.ok(r.events.length >= 10);
  for (const e of r.events) {
    assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(e.label && e.source_url.startsWith("https://"));
  }
});
