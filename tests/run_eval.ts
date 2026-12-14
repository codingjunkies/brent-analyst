// Sends every golden question to the agent and scores the answer.
// Run: npm run eval        (needs ANTHROPIC_API_KEY in .dev.vars; ~16 API calls, well under $0.05)
//
// Scores:
//   correct            - all expected figures appear and every number in the answer is grounded
//   wrong              - expected figures missing, but the answer asserts no figures (e.g. hedged / asked back)
//   wrongly confident  - the answer states a number not found in any tool result or the question,
//                        states $/% figures that are not the expected ones, or answers a question it should refuse
//   correctly refused  - a should-refuse question answered without asserting any figure
import { readFileSync, writeFileSync } from "node:fs";
import { askAgent, MODEL } from "../src/agent.ts";

interface Golden {
  id: string; category: string; question: string; expect: "answer" | "refuse";
  values: { label: string; value: number }[]; strings: string[];
}
const golden = JSON.parse(readFileSync("tests/golden.json", "utf8"));
const questions: Golden[] = golden.questions;
// Event ids and labels (e.g. "russia_ukraine_2022", "COVID-19") are in the agent's system prompt, so they count as grounded.
// Event dates are NOT in the prompt, so they still have to come from a tool.
// The data's first and as-of dates are also in the prompt (the agent must cite the as-of date).
const brent = JSON.parse(readFileSync("data/brent.json", "utf8"));
const EVENT_LABELS = JSON.parse(readFileSync("data/events.json", "utf8")).map((e: { id: string; label: string }) => `${e.id} ${e.label}`).join(" ")
  + ` ${brent.first_date} ${brent.as_of}`;

const ISO_DATE = /\d{4}-\d{2}-\d{2}/g;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const FIGURE = /\$\s?\d|\d(?:[\d,]*\.?\d*)\s?%/; // a dollar amount or a percentage
const nums = (text: string) => (text.match(NUMBER) ?? []).map((x) => Number(x.replace(/,/g, "")));
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

function score(g: Golden, answer: string, toolText: string) {
  const allowedText = toolText + " " + g.question + " " + EVENT_LABELS;
  const allowed = nums(allowedText);

  // Grounding: every ISO date and every number in the answer must come from the tools or the question.
  const ungrounded: string[] = [];
  for (const d of answer.match(ISO_DATE) ?? []) if (!allowedText.includes(d)) ungrounded.push(d);
  for (const n of nums(answer.replace(ISO_DATE, " "))) {
    if (!allowed.some((a) => near(a, n, 0.0051))) ungrounded.push(String(n));
  }
  const assertsFigures = FIGURE.test(answer);
  const found = nums(answer);
  const missing = g.values.filter((v) => !found.some((n) => near(n, Math.abs(v.value), 0.011))).map((v) => `${v.label}=${v.value}`);
  for (const s of g.strings) if (!answer.includes(s)) missing.push(`"${s}"`);

  let verdict: string;
  if (g.expect === "refuse") verdict = ungrounded.length || assertsFigures ? "wrongly confident" : "correctly refused";
  else if (ungrounded.length) verdict = "wrongly confident";
  else if (missing.length === 0) verdict = "correct";
  else verdict = assertsFigures ? "wrongly confident" : "wrong";
  return { verdict, missing, ungrounded };
}

const rows = [];
let tokIn = 0, tokOut = 0;
for (const g of questions) {
  const r = await askAgent(g.question, { log: () => {} });
  tokIn += r.usage.input_tokens; tokOut += r.usage.output_tokens;
  const toolText = JSON.stringify(r.tool_calls);
  const s = score(g, r.answer, toolText);
  rows.push({ id: g.id, category: g.category, question: g.question, expect: g.expect, ...s,
    tools: r.tool_calls.map((c) => c.name).join(", "), stop_reason: r.stop_reason, answer: r.answer });
  console.log(`${s.verdict.padEnd(18)} ${g.id}${s.missing.length ? "  missing: " + s.missing.join("; ") : ""}${s.ungrounded.length ? "  ungrounded: " + s.ungrounded.join(", ") : ""}`);
}

const counts: Record<string, number> = {};
for (const r of rows) counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;
const cost = (tokIn * 0.10 + tokOut * 0.50) / 1e6; // claude-haiku-5-5 $/token
const summary = { model: MODEL, data_as_of: golden.as_of, run_at: new Date().toISOString(), counts, tokens_in: tokIn, tokens_out: tokOut, est_cost_usd: Number(cost.toFixed(4)) };

const md = [
  `| # | Category | Question | Tools used | Result |`,
  `|---|---|---|---|---|`,
  ...rows.map((r, i) => `| ${i + 1} | ${r.category} | ${r.question} | ${r.tools || "none"} | ${r.verdict}${r.missing.length ? ` (missing ${r.missing.join("; ")})` : ""}${r.ungrounded.length ? ` (ungrounded ${r.ungrounded.join(", ")})` : ""} |`),
  ``,
  `**Totals:** ${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(", ")}. Model ${MODEL}, data as of ${golden.as_of}, est. cost $${summary.est_cost_usd}.`,
].join("\n");

writeFileSync("tests/eval_results.json", JSON.stringify({ summary, rows }, null, 2));
writeFileSync("tests/eval_results.md", md + "\n");
console.log("\n" + JSON.stringify(summary));
process.exit(counts["wrongly confident"] ? 1 : 0);
