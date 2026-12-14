// One-off download of FRED series DCOILBRENTEU (Brent spot, EIA via FRED) into data/brent.json.
// Run: npm run fetch-data
import { writeFileSync, mkdirSync } from "node:fs";

const SERIES = "DCOILBRENTEU";
const URL = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${SERIES}`;

const res = await fetch(URL);
if (!res.ok) throw new Error(`FRED download failed: HTTP ${res.status}`);
const lines = (await res.text()).trim().split(/\r?\n/);

const rows: [string, number][] = [];
for (const line of lines.slice(1)) {          // skip header "observation_date,DCOILBRENTEU"
  const [date, value] = line.split(",");
  const price = Number(value);
  // FRED marks non-trading days (holidays) as "." or blank: drop them.
  if (/^\d{4}-\d{2}-\d{2}$/.test(date) && value !== "." && value !== "" && Number.isFinite(price)) {
    rows.push([date, price]);
  }
}
if (rows.length < 1000) throw new Error(`Suspiciously few rows: ${rows.length}`);

const out = {
  series_id: SERIES,
  label: "Brent spot (EIA via FRED)",
  description: "Europe Brent Spot Price FOB, US dollars per barrel, daily. Source: U.S. EIA, retrieved from FRED. Not ICE Brent futures.",
  source_url: `https://fred.stlouisfed.org/series/${SERIES}`,
  units: "USD per barrel",
  downloaded_at: new Date().toISOString().slice(0, 10),
  first_date: rows[0][0],
  as_of: rows[rows.length - 1][0],
  rows,
};

mkdirSync("data", { recursive: true });
writeFileSync("data/brent.json", JSON.stringify(out));
console.log(`Saved ${rows.length} trading days, ${out.first_date} to ${out.as_of}`);
