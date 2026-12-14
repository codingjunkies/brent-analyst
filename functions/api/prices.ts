// GET /api/prices -> full daily Brent spot series for the chart (no AI call, cached for a day).
import brent from "../../data/brent.json";

export async function onRequestGet() {
  return new Response(JSON.stringify({ label: brent.label, series: brent.series_id, as_of: brent.as_of, rows: brent.rows }), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=86400" },
  });
}
