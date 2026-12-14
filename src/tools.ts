// Read-only analysis tools over Brent spot (EIA via FRED). All maths happens here, never in the LLM.
// Every result includes the series, source label, as-of date and tool name. Problems come back as { error }.
import brent from "../data/brent.json";
import eventsData from "../data/events.json";

export type Row = [string, number];
export interface BrentEvent {
  id: string; label: string; date: string; end_date: string | null;
  source_url: string; verified: boolean; note: string;
}

const ROWS = brent.rows as Row[];
const DATES = ROWS.map((r) => r[0]);
const PRICES = ROWS.map((r) => r[1]);
const EVENTS = eventsData as BrentEvent[];
const FIRST = DATES[0];
const LAST = DATES[DATES.length - 1];

const META = {
  series: brent.series_id,
  source: brent.label,
  source_url: brent.source_url,
  units: brent.units,
  as_of: brent.as_of,
};

type Result = Record<string, unknown>;
const ok = (tool: string, values: Result): Result => ({ tool, ...values, ...META });
const fail = (tool: string, error: string): Result => ({ tool, error, ...META });

const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (from: number, to: number) => (to / from - 1) * 100;

// ---------- date helpers ----------

/** Returns "YYYY-MM-DD" for a valid calendar date, or null. Accepts "latest". */
function parseDate(input: string): string | null {
  if (input === "latest") return LAST;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) return null;
  const d = new Date(input + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === input ? input : null;
}

/** Index of the last trading day on or before `date` (ISO strings sort correctly). -1 if none. */
function idxOnOrBefore(date: string): number {
  let lo = 0, hi = DATES.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (DATES[mid] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Validates a date input and checks it lies within the data. Returns an index or an error message. */
function locate(input: string): { idx: number; date: string } | { error: string } {
  const date = parseDate(input);
  if (!date) return { error: `"${input}" is not a valid date. Use YYYY-MM-DD or "latest".` };
  if (date < FIRST) return { error: `${date} is before the data starts (${FIRST}).` };
  if (date > LAST) return { error: `${date} is after the latest available data (${LAST}). No price exists for it.` };
  return { idx: idxOnOrBefore(date), date };
}

const findEvent = (id: string) => EVENTS.find((e) => e.id === id);
const eventInfo = (e: BrentEvent) => ({ id: e.id, label: e.label, date: e.date, end_date: e.end_date, source_url: e.source_url, verified: e.verified });

// ---------- pure maths (exported for unit tests) ----------

/** Stats for holding from prices[0] (entry) to prices[last] (exit). */
export function holdingStats(prices: number[], dates: string[]) {
  const entry = prices[0], exit = prices[prices.length - 1];
  let peak = entry, peakDate = dates[0];
  let maxDd = 0, ddPeakDate = dates[0], ddTroughDate = dates[0];
  let underwater = 0;
  for (let i = 1; i < prices.length; i++) {
    const p = prices[i];
    if (p < entry) underwater++;
    if (p > peak) { peak = p; peakDate = dates[i]; }
    const dd = p / peak - 1;
    if (dd < maxDd) { maxDd = dd; ddPeakDate = peakDate; ddTroughDate = dates[i]; }
  }
  return {
    entry_price: entry,
    exit_price: exit,
    profit_per_bbl_usd: r2(exit - entry),
    return_pct: r2(pct(entry, exit)),
    max_drawdown_pct: r2(maxDd * 100),
    max_drawdown_peak_date: ddPeakDate,
    max_drawdown_trough_date: ddTroughDate,
    trading_days_held: prices.length - 1,
    trading_days_underwater: underwater,
  };
}

/** Share (%) of values whose absolute size is strictly smaller than |x|. */
export function absPercentile(x: number, values: number[]): number {
  const a = Math.abs(x);
  let below = 0;
  for (const v of values) if (Math.abs(v) < a) below++;
  return Math.round((below / values.length) * 1000) / 10;
}

const windowCache = new Map<number, number[]>();
/** All overlapping N-trading-day % returns in the full history. */
function allWindowReturns(n: number): number[] {
  let out = windowCache.get(n);
  if (!out) {
    out = [];
    for (let i = 0; i + n < PRICES.length; i++) out.push(pct(PRICES[i], PRICES[i + n]));
    windowCache.set(n, out);
  }
  return out;
}

// ---------- tools ----------

/** 1. Price on a date, or on the nearest prior trading day. */
export function get_price(date: string): Result {
  const T = "get_price";
  const loc = locate(date);
  if ("error" in loc) return fail(T, loc.error);
  const priceDate = DATES[loc.idx];
  const traded = priceDate === loc.date;
  return ok(T, {
    requested_date: loc.date,
    price_date: priceDate,
    price_usd_per_bbl: PRICES[loc.idx],
    was_trading_day: traded,
    note: traded ? "" : `${loc.date} was not a trading day in this series; using the nearest prior trading day ${priceDate}.`,
  });
}

/** 2. Absolute and % change between two dates. */
export function price_change(start: string, end: string): Result {
  const T = "price_change";
  const a = locate(start), b = locate(end);
  if ("error" in a) return fail(T, `start: ${a.error}`);
  if ("error" in b) return fail(T, `end: ${b.error}`);
  if (a.idx >= b.idx) return fail(T, `start (${a.date}) must resolve to an earlier trading day than end (${b.date}).`);
  const p0 = PRICES[a.idx], p1 = PRICES[b.idx];
  return ok(T, {
    start: { requested_date: a.date, price_date: DATES[a.idx], price_usd_per_bbl: p0 },
    end: { requested_date: b.date, price_date: DATES[b.idx], price_usd_per_bbl: p1 },
    change_usd: r2(p1 - p0),
    change_pct: r2(pct(p0, p1)),
    note: "Non-trading dates use the nearest prior trading day.",
  });
}

/** 3. Moves over N trading days after an event, and how unusual they are versus all history. */
export function event_window(event_or_date: string, windows: number[] = [1, 5, 20]): Result {
  const T = "event_window";
  const ev = findEvent(event_or_date);
  if (!ev && !parseDate(event_or_date)) {
    return fail(T, `"${event_or_date}" is not an event id in the events table and not a YYYY-MM-DD date. Call list_events, or ask the user for a date.`);
  }
  if (!Array.isArray(windows) || windows.length === 0 || windows.some((n) => !Number.isInteger(n) || n < 1 || n > 250)) {
    return fail(T, "windows must be a list of whole numbers of trading days between 1 and 250.");
  }
  const date = ev ? ev.date : event_or_date;
  const loc = locate(date);
  if ("error" in loc) return fail(T, loc.error);

  // Base = close on the last trading day strictly BEFORE the event date, so the event day's own move is included.
  const base = DATES[loc.idx] === loc.date ? loc.idx - 1 : loc.idx;
  if (base < 0) return fail(T, `No trading day before ${loc.date} in the data.`);

  const results = windows.map((n) => {
    const t = base + n;
    if (t >= PRICES.length) {
      return { trading_days: n, available: false, note: `Not enough data after the event (data ends ${LAST}).` };
    }
    const move = pct(PRICES[base], PRICES[t]);
    const hist = allWindowReturns(n);
    return {
      trading_days: n,
      available: true,
      end_date: DATES[t],
      end_price_usd_per_bbl: PRICES[t],
      change_usd: r2(PRICES[t] - PRICES[base]),
      change_pct: r2(move),
      abs_move_percentile: absPercentile(move, hist),
      historical_windows_compared: hist.length,
    };
  });

  return ok(T, {
    event: ev ? eventInfo(ev) : null,
    event_date: loc.date,
    base_date: DATES[base],
    base_price_usd_per_bbl: PRICES[base],
    windows: results,
    method: `Base = close on the last trading day before the event date. An N-day move runs from the base close to the close N trading days later. abs_move_percentile = % of all overlapping N-day windows since ${FIRST} with a smaller absolute % move (e.g. 95 = bigger than 95% of them). Shows association only, not cause.`,
  });
}

/** 4. Buy-and-hold outcome. entry = date, event id, or period id (e.g. crash_2014_16). exit = date or "latest". */
export function what_if_bought(entry: string, exit: string = "latest"): Result {
  const T = "what_if_bought";
  const x = locate(exit);
  if ("error" in x) return fail(T, `exit: ${x.error}`);

  const ev = findEvent(entry);
  if (!ev && !parseDate(entry)) {
    return fail(T, `"${entry}" is not an event/period id in the events table and not a YYYY-MM-DD date. Call list_events, or ask the user for a date.`);
  }

  // Single entry date (a plain date or a one-day event).
  if (!ev || !ev.end_date) {
    const e = locate(ev ? ev.date : entry);
    if ("error" in e) return fail(T, `entry: ${e.error}`);
    if (e.idx >= x.idx) return fail(T, `entry (${DATES[e.idx]}) must be before exit (${DATES[x.idx]}).`);
    return ok(T, {
      event: ev ? eventInfo(ev) : null,
      entry_requested: e.date,
      entry_date: DATES[e.idx],
      exit_requested: x.date,
      exit_date: DATES[x.idx],
      ...holdingStats(PRICES.slice(e.idx, x.idx + 1), DATES.slice(e.idx, x.idx + 1)),
      note: "Non-trading dates use the nearest prior trading day. Drawdown = worst peak-to-trough fall in daily closes while holding. Underwater = trading days closing below the entry price. Ignores costs, rolls and FX.",
    });
  }

  // Named period: actual trough entry + average entry over the period.
  const s = locate(ev.date), f = locate(ev.end_date);
  if ("error" in s) return fail(T, `period start: ${s.error}`);
  if ("error" in f) return fail(T, `period end: ${f.error}`);
  const startIdx = DATES[s.idx] === s.date ? s.idx : s.idx + 1; // first trading day on/after the period start
  const endIdx = f.idx;
  let trough = startIdx, sum = 0;
  for (let i = startIdx; i <= endIdx; i++) {
    if (PRICES[i] < PRICES[trough]) trough = i;
    sum += PRICES[i];
  }
  const avg = sum / (endIdx - startIdx + 1);
  if (trough >= x.idx) return fail(T, `exit (${DATES[x.idx]}) must be after the period's trough (${DATES[trough]}).`);
  const exitPrice = PRICES[x.idx];

  return ok(T, {
    event: eventInfo(ev),
    exit_requested: x.date,
    exit_date: DATES[x.idx],
    trough_entry: {
      entry_date: DATES[trough],
      ...holdingStats(PRICES.slice(trough, x.idx + 1), DATES.slice(trough, x.idx + 1)),
    },
    average_entry: {
      period_start: DATES[startIdx],
      period_end: DATES[endIdx],
      trading_days_in_period: endIdx - startIdx + 1,
      avg_entry_price: r2(avg),
      exit_price: exitPrice,
      profit_per_bbl_usd: r2(exitPrice - avg),
      return_pct: r2(pct(avg, exitPrice)),
    },
    note: "Trough entry = buying at the single lowest daily close in the period (hindsight, best case). Average entry = simple mean of daily closes in the period (buying an equal number of barrels each trading day). Drawdown and underwater are reported for the trough entry only. Ignores costs, rolls and FX.",
  });
}

/** 5. The curated events table. */
export function list_events(): Result {
  return ok("list_events", {
    events: EVENTS.map(eventInfo),
    note: "Curated, hand-checked list. Events not in this table are not known to the tools.",
  });
}

export const DATA_RANGE = { first: FIRST, last: LAST };
