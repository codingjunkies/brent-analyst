// Cloudflare Pages Function: /api/chat
//   GET  -> data label and as-of date (no AI call, no access code needed)
//   POST -> { question } with header X-Access-Code; answers via the agent
// Cost protection: access code + daily request cap stored in KV.
import { askAgent } from "../../src/agent.ts";
import brent from "../../data/brent.json";

interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}
interface Env {
  ANTHROPIC_API_KEY: string; // secret
  ACCESS_CODE: string;       // secret
  DAILY_CAP?: string;        // plain variable, default 50
  RATE_KV: KV;               // KV namespace binding
}
interface Ctx { request: Request; env: Env }

// The trading days the tools actually used, so the chart can highlight the period being discussed.
const FOCUS_KEYS = new Set(["price_date", "base_date", "end_date", "entry_date", "exit_date", "period_start", "period_end"]);
function collectDates(o: unknown, out: string[]) {
  if (Array.isArray(o)) { for (const x of o) collectDates(x, out); return; }
  if (!o || typeof o !== "object") return;
  for (const [k, v] of Object.entries(o)) {
    if (FOCUS_KEYS.has(k) && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) out.push(v);
    else collectDates(v, out);
  }
}
function focusOf(results: unknown[]): { start: string; end: string } | null {
  const dates: string[] = [];
  collectDates(results, dates);
  if (!dates.length) return null;
  dates.sort();
  return { start: dates[0], end: dates[dates.length - 1] };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function onRequestGet({ env }: Ctx) {
  return json({ label: brent.label, series: brent.series_id, first_date: brent.first_date, as_of: brent.as_of, daily_cap: Number(env.DAILY_CAP ?? 50) });
}

export async function onRequestPost({ request, env }: Ctx) {
  // 1. Access code
  if (!env.ACCESS_CODE || request.headers.get("x-access-code") !== env.ACCESS_CODE) {
    return json({ error: "Invalid or missing access code." }, 401);
  }

  // 2. Input
  let question = "";
  try { question = String(((await request.json()) as { question?: unknown }).question ?? "").trim(); } catch { /* fallthrough */ }
  if (!question) return json({ error: "Please type a question." }, 400);
  if (question.length > 500) return json({ error: "Please keep questions under 500 characters." }, 400);

  // 3. Daily cap (counts attempts; resets at 00:00 UTC). KV is eventually consistent, so the cap is approximate.
  const cap = Number(env.DAILY_CAP ?? 50);
  const key = `requests:${new Date().toISOString().slice(0, 10)}`;
  const used = Number((await env.RATE_KV.get(key)) ?? 0);
  if (used >= cap) {
    return json({ error: `Daily limit of ${cap} questions reached. It resets at 00:00 UTC. Please try again tomorrow.` }, 429);
  }
  await env.RATE_KV.put(key, String(used + 1), { expirationTtl: 60 * 60 * 48 });

  // 4. Agent (askAgent logs question, tool calls and answer to the console -> Cloudflare logs)
  try {
    const r = await askAgent(question, { apiKey: env.ANTHROPIC_API_KEY });
    return json({
      answer: r.answer,
      tool_calls: r.tool_calls.map(({ name, input }) => ({ name, input })),
      focus: focusOf(r.tool_calls.map((c) => c.result)),
      model: r.model,
      as_of: brent.as_of,
      requests_left_today: Math.max(0, cap - used - 1),
    });
  } catch (e) {
    console.log(JSON.stringify({ t: new Date().toISOString(), question, error: (e as Error).message }));
    return json({ error: "The AI service failed to answer. Please try again in a moment." }, 502);
  }
}
