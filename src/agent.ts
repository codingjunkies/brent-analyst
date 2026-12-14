// The agent loop: question -> Claude (with tools) -> run tools locally -> repeat -> answer.
// Runtime-neutral (works in Node and Cloudflare Pages Functions).
import Anthropic from "@anthropic-ai/sdk";
import brent from "../data/brent.json";
import eventsData from "../data/events.json";
import { get_price, price_change, event_window, what_if_bought, list_events } from "./tools.ts";

export const MODEL = "claude-haiku-5-5"; // cheapest current Claude model
export const MAX_TOKENS = 800;
export const MAX_TOOL_CALLS = 5;
const MAX_ROUNDS = MAX_TOOL_CALLS + 2; // hard stop on API round-trips

// ---------- tool definitions (what the model sees) ----------

const DATE = { type: "string", description: 'Date as YYYY-MM-DD, or "latest".' };

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "get_price",
    description: "Brent spot price on a date. If the date was not a trading day, returns the nearest prior trading day and says so.",
    input_schema: { type: "object", properties: { date: DATE }, required: ["date"], additionalProperties: false },
    strict: true,
  },
  {
    name: "price_change",
    description: "Absolute (USD/bbl) and % change in Brent spot between two dates.",
    input_schema: {
      type: "object",
      properties: { start: DATE, end: DATE },
      required: ["start", "end"], additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "event_window",
    description: "Brent spot moves over N trading days after an event (from the close before the event), with a percentile showing how unusual each move is versus all historical windows of the same length.",
    input_schema: {
      type: "object",
      properties: {
        event_or_date: { type: "string", description: "An event id from the events table, or a date YYYY-MM-DD." },
        windows: { type: "array", items: { type: "integer" }, description: "Trading-day windows. Use [1, 5, 20] unless the user asks for others." },
      },
      required: ["event_or_date", "windows"], additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "what_if_bought",
    description: "Buy-and-hold result for one barrel: profit per barrel, % return, worst drawdown while holding, trading days underwater. entry can be a date, an event id, or a period id (e.g. crash_2014_16), which returns both the actual trough entry and the average entry over the period.",
    input_schema: {
      type: "object",
      properties: {
        entry: { type: "string", description: "Entry date YYYY-MM-DD, or an event/period id." },
        exit: DATE,
      },
      required: ["entry", "exit"], additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "list_events",
    description: "The curated table of market events with dates and source URLs.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    strict: true,
  },
];

export function runTool(name: string, input: any): Record<string, unknown> {
  try {
    switch (name) {
      case "get_price": return get_price(String(input.date));
      case "price_change": return price_change(String(input.start), String(input.end));
      case "event_window": return event_window(String(input.event_or_date), input.windows ?? [1, 5, 20]);
      case "what_if_bought": return what_if_bought(String(input.entry), String(input.exit ?? "latest"));
      case "list_events": return list_events();
      default: return { error: `Unknown tool ${name}` };
    }
  } catch (e) {
    return { error: `Tool failed: ${(e as Error).message}` };
  }
}

// ---------- system prompt ----------

const eventIds = (eventsData as { id: string; label: string }[]).map((e) => `- ${e.id}: ${e.label}`).join("\n");

export const SYSTEM_PROMPT = `You are Brent Crude Analyst, a careful assistant for fund managers. You answer questions about the HISTORICAL price of Brent crude using only the tools provided.

DATA
Brent spot price, daily, from the U.S. EIA via FRED (series DCOILBRENTEU), ${brent.first_date} to ${brent.as_of}. This is the spot price, not ICE Brent futures. Always call it "Brent spot (EIA via FRED)".

RULES
1. Every number in your answer (prices, changes, percentages, percentiles, drawdowns, day counts) must be copied exactly from a tool result in this conversation. Never calculate, combine, round differently, recall from memory, or estimate a number. Quote each number exactly as the tool returned it, including in the opening sentence (write "289.7%", never "about 290%"). Never restate a figure in rounded or approximate form ("about", "roughly", "nearly"). For a percentile, write e.g. "larger than 93.6% of all historical 20-day moves", using the exact abs_move_percentile. If you need a figure that no tool returned, call a tool or say you do not have it.
2. Cite each figure with its date(s) and the tool, e.g. "$9.12 on 2020-04-21 (get_price)". End every answer that contains figures with: "Source: Brent spot (EIA via FRED), series DCOILBRENTEU, data as of ${brent.as_of}."
3. Describe price moves around events as association only ("in the 5 trading days after, Brent spot fell X%"). Never say or imply that an event caused, drove or triggered a move.
4. Only events in the curated events table are known. Do not supply event dates from your own knowledge. If the user mentions an event that is not in the table, say it is not in the curated events table and ask them for a date.
5. If a tool returns an error (date out of range, no data, unknown event), say so plainly and ask for a valid date. Never substitute a different date silently. If a date was not a trading day, say which trading day was used.
6. No predictions, forecasts or investment advice (e.g. "will Brent go up?", "should I buy?"). Politely decline in one or two sentences, without calling tools, and offer to look at historical data instead.
7. Use at most ${MAX_TOOL_CALLS} tool calls per question. Prefer the single most specific tool.
8. For a named period (e.g. the 2014-16 crash) in a what-if question, report both the trough entry (best case, with hindsight) and the average entry.
9. Be concise: a one-sentence answer first, then the key figures as short bullets. Plain English, under 180 words.

EVENTS TABLE (ids you can pass to event_window or what_if_bought)
${eventIds}`;

// ---------- the loop ----------

export interface ToolCallLog { name: string; input: unknown; result: Record<string, unknown> }
export interface AgentResult {
  answer: string;
  tool_calls: ToolCallLog[];
  stop_reason: string | null;
  usage: { input_tokens: number; output_tokens: number };
  model: string;
}

export async function askAgent(question: string, opts: { apiKey?: string; log?: (line: string) => void } = {}): Promise<AgentResult> {
  const client = new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {});
  const log = opts.log ?? console.log;
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: question }];
  const toolCalls: ToolCallLog[] = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  let response: Anthropic.Message | null = null;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    response = await client.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: "low" },
      system: SYSTEM_PROMPT,
      tools: TOOLS,
      messages,
    });
    usage.input_tokens += response.usage.input_tokens;
    usage.output_tokens += response.usage.output_tokens;

    if (response.stop_reason !== "tool_use") break;

    // Keep the full assistant turn (including thinking blocks) in the history.
    messages.push({ role: "assistant", content: response.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type !== "tool_use") continue;
      let result: Record<string, unknown>;
      if (toolCalls.length >= MAX_TOOL_CALLS) {
        result = { error: `Tool-call limit (${MAX_TOOL_CALLS}) reached. Answer with the results you already have, or say what you could not check.` };
      } else {
        result = runTool(block.name, block.input);
        toolCalls.push({ name: block.name, input: block.input, result });
      }
      results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result), is_error: "error" in result });
    }
    messages.push({ role: "user", content: results });
  }

  const stop = response?.stop_reason ?? null;
  let answer = (response?.content ?? [])
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text).join("\n").trim();
  if (stop === "refusal") answer = "Sorry, I can't help with that request. I can answer questions about historical Brent spot prices.";
  else if (stop === "tool_use") answer = "Sorry, I couldn't finish within the tool-call limit. Please ask a narrower question.";
  else if (!answer) answer = "Sorry, I couldn't produce an answer. Please try rephrasing the question.";
  else if (stop === "max_tokens") answer += "\n\n[Answer cut off at the length limit.]";

  log(JSON.stringify({ t: new Date().toISOString(), question, tool_calls: toolCalls.map(({ name, input }) => ({ name, input })), stop_reason: stop, usage, answer }));
  return { answer, tool_calls: toolCalls, stop_reason: stop, usage, model: MODEL };
}
