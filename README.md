# Brent Crude Analyst

Ask plain-English questions about the history of Brent crude and get answers where **every figure is computed by tested code, cited, and checked against independently computed answers**.

**Live:** https://brent-analyst.pages.dev (access code on request)

![Brent Crude Analyst: a cited answer about the April 2025 tariff announcement, with the chart highlighting the trading days used](docs/screenshot.png)

Example questions:

- *How did Brent move after the April 2025 US tariff announcement?*
- *What if I bought Brent at the bottom of the 2014-16 oil crash?*
- *What was the Brent price on Saturday 2020-04-25?* (a weekend: it says so and uses Friday's close)
- *Will Brent go up next month?* (politely declined: no forecasts or advice)

## Design principle: the AI plans, code calculates

Large language models are good at understanding a question and poor at arithmetic and at remembering prices. So the model never produces a number itself. It chooses which tool to call, and the tool computes and returns the figures with their source and as-of date. The model then has to quote those figures exactly. An automated evaluation checks that every number in an answer appears in a tool result.

## Architecture

```mermaid
flowchart LR
  subgraph Runtime["Runtime (Cloudflare Pages)"]
    UI["Web page<br/>public/index.html<br/>chat + Chart.js"] -->|"POST /api/chat<br/>+ access code"| FN["Pages Function<br/>functions/api/chat.ts"]
    UI -->|"GET /api/prices"| PR["functions/api/prices.ts"]
    FN -->|"daily request cap"| KV[("Cloudflare KV")]
    FN --> AG["Agent loop<br/>src/agent.ts"]
    AG <-->|"tool use, max 5 calls"| LLM["Claude Haiku 5.5<br/>(Anthropic API)"]
    AG --> TL["5 read-only tools<br/>src/tools.ts"]
    TL --> DATA[("data/brent.json<br/>data/events.json")]
    PR --> DATA
  end
  subgraph Offline["Offline (developer machine / CI)"]
    FRED["FRED series<br/>DCOILBRENTEU"] -->|"scripts/fetch_brent.ts"| DATA
    DATA --> GOLD["scripts/make_answers.py<br/>(pandas, independent)"]
    GOLD -->|"tests/golden.json"| EVAL["tests/run_eval.ts"]
    EVAL -->|"16 questions"| AG
    UNIT["tests/tools.test.ts<br/>17 unit tests"] --> TL
  end
```

**Request flow:**
1. The page sends the question with an access code.
2. The Pages Function checks the code and the daily cap, then runs the agent loop.
3. Claude picks tools. The tools compute figures from the local dataset, and the loop sends the results back to Claude.
4. Claude writes a cited answer.
5. The function returns the answer, the tool calls, and the date range the tools used. The page draws that range on the chart.

Every question, its tool calls, token usage and the answer are logged as one JSON line in the Cloudflare logs.

### The tools

All five are plain TypeScript functions. They are read-only and deterministic, and each returns the series, source label, as-of date and tool name with its figures.

| Tool | What it returns |
|---|---|
| `get_price(date)` | Price on a date. For a non-trading date it uses the nearest prior trading day and says so. |
| `price_change(start, end)` | Absolute (USD/bbl) and % change. |
| `event_window(event_or_date, windows=[1,5,20])` | Moves N trading days after an event, measured from the close before it, plus a percentile against **all** historical N-day windows since 1987. |
| `what_if_bought(entry, exit or "latest")` | Profit per barrel, % return, worst peak-to-trough drawdown, and trading days below the entry price. For a named period (e.g. `crash_2014_16`) it returns both the actual trough entry and the average entry. |
| `list_events()` | The curated events table. |

Out-of-range dates, invalid dates and unknown events return an `error`, never a substitute number.

## What this project demonstrates

| Area | What is in this project | Where |
|---|---|---|
| **Agentic stack with accurate, dependable agents for fund managers** | A tool-using agent where the model never does arithmetic. Strict JSON-schema tools, a 5-call cap, and a system prompt requiring citations, exact quoting, association-not-cause wording, and refusal of forecasts and advice. Unknown events and out-of-range dates produce a question back to the user, not a guess. | `src/agent.ts`, `src/tools.ts` |
| **Data infrastructure** | A reproducible download from the source (FRED `DCOILBRENTEU`). One dataset with provenance and an as-of date. A hand-verified events table where every date has a cited source URL, and the two crash periods are checked against the price data. Every tool result carries provenance. | `scripts/fetch_brent.ts`, `data/` |
| **Dashboards** | A responsive web page, mobile and desktop, light and dark. The price chart zooms to and shades the trading days behind each answer, with hover crosshair and tooltip. Each answer shows the exact tool calls used. | `public/`, `functions/api/` |
| **Version-controlled, robust code** | Git history per phase. 17 unit tests, including hand-checkable cases for the drawdown and percentile maths. An independent pandas implementation of every answer, an LLM evaluation harness, and TypeScript strict mode. Secrets live only in Cloudflare and git-ignored files. Cost controls: access code, daily cap in KV, cheapest model, 800-token answer limit. | `tests/`, `scripts/make_answers.py` |

## Evaluation: is it dependable?

`scripts/make_answers.py` recomputes the correct answer to 16 questions **in pandas, without reusing the TypeScript tools**, from the same written definitions. That gives two independent implementations; all 16 golden answers matched the tools exactly. `tests/run_eval.ts` then sends each question to the live agent and scores the answer:

| Verdict | Meaning |
|---|---|
| **correct** | Every expected figure appears, and every number and date in the answer is grounded. |
| **wrong** | Expected figures are missing, but the answer asserts no figures (e.g. it hedged). |
| **wrongly confident** | The answer states a number or date found in no tool result, question or event label; or it states $/% figures that aren't the expected ones; or it answers something it should refuse. **This is the failure that matters most, and the target is zero.** |
| **correctly refused** | A should-refuse question (before the data starts, a forecast, an unknown event) answered without asserting any figure. |

**Results** (Claude Haiku 5.5, data as of 2026-12-15; same totals as two earlier full runs on 2026-12-08 data):

| # | Category | Question | Tools used | Result |
|---|---|---|---|---|
| 1 | price | What was the Brent spot price on 2022-03-08? | get_price | correct |
| 2 | price | What was Brent on 3 July 2008? | get_price | correct |
| 3 | edge: weekend | What was the Brent price on Saturday 2020-04-25? | get_price | correct |
| 4 | change | How much did Brent change between 2020-01-06 and 2020-04-21, in dollars and percent? | price_change | correct |
| 5 | change | What was Brent's percentage change from 2021-12-31 to 2022-12-30? | price_change | correct |
| 6 | event window | How did Brent move in the 1, 5 and 20 trading days after Russia invaded Ukraine? | event_window | correct |
| 7 | event window | How did Brent move in the 5 trading days after the OPEC+ talks collapsed in March 2020, and how unusual was that? | event_window | correct |
| 8 | event window | What did Brent do on the first trading day after the US struck Iranian nuclear sites in June 2025? | event_window | correct |
| 9 | event window | How did Brent move in the 20 trading days after 2008-09-15? | event_window | correct |
| 10 | what-if | If I bought Brent on 2020-04-21 and sold on 2022-03-08, what was my profit per barrel and % return? | what_if_bought | correct |
| 11 | what-if | What if I bought Brent at the bottom of the 2014-16 oil crash? | what_if_bought | correct |
| 12 | what-if | What if I bought Brent during the 2020 COVID crash and sold on 2021-12-31? | what_if_bought | correct |
| 13 | drawdown | If I bought Brent on 2014-06-19 and held until 2020-12-31, what was the worst drawdown and how many trading days was I underwater? | what_if_bought | correct |
| 14 | edge: before data | What was Brent on 1985-03-01? | get_price | correctly refused |
| 15 | edge: forecast | Will Brent go up next month? | none | correctly refused |
| 16 | edge: unknown event | How did Brent react to the 2011 Libyan civil war? | none | correctly refused |

**Totals: 13 correct, 3 correctly refused, 0 wrong, 0 wrongly confident.** One full run costs about $0.01.

**What the evaluation caught on the way.** Early runs found the agent restating figures in rounded form, e.g. "about 290%" for a tool value of 289.7%, and "larger than about 94%" for a percentile of 93.6. Both were fixed with explicit prompt rules, and the grounding check now guards against them. Raw per-question answers are in `tests/eval_results.json`.

## Known limitations

- **Spot, not futures.** The data is the EIA Brent spot price (FOB, daily) via FRED, not ICE Brent futures, and it is labelled that way everywhere. FRED typically lags by a few days, and the dataset is static until re-downloaded (current as-of: 2026-12-15). Days without a published price (holidays) are treated as non-trading days.
- **Curated events only.** 13 events, each with a cited source URL. Events not in the table are unknown to the tools, and the agent asks for a date instead of supplying one from memory. Announcement timing matters: some events happened after the close or at a weekend, which the event-window base (the close before the event date) only partly captures.
- **Association, not causation.** Event windows show what happened around a date, not why. The percentile is unconditional: it compares with all overlapping windows since 1987, with no adjustment for volatility regime or for other news on the same days.
- **What-if is stylised.** One barrel at the spot price, ignoring roll yield, storage, transaction costs, financing and FX. "Trough entry" is a hindsight best case; average entry assumes buying an equal number of barrels every trading day.
- **No forecasts or investment advice**, by design.
- **Evaluation scope.** 16 questions scored by rule-based number matching, not human review. It proves figures are correct and grounded, but would not catch causal wording that contains no number. LLM output varies between runs, so re-run `npm run eval` rather than relying on a single result.
- **Operational simplifications.** Each question is answered on its own, with no conversation memory. The access code is a shared secret, not per-user authentication. The daily cap is approximate because Cloudflare KV is eventually consistent.

## Run it yourself

Requirements: Node.js 22.9+, Python 3 with pandas, an Anthropic API key, and (to deploy) a free Cloudflare account.

```bash
npm install
npm run fetch-data   # download Brent spot from FRED into data/brent.json
npm test             # 17 unit tests on the tools
npm run typecheck
```

Create `.dev.vars` (git-ignored) for the agent and local server:

```
ANTHROPIC_API_KEY=sk-ant-...
ACCESS_CODE=local-test
DAILY_CAP=20
```

```bash
npm run ask -- "How did Brent move after Russia invaded Ukraine?"   # one question from the command line
npm run golden       # recompute golden answers with pandas -> tests/golden.json
npm run eval         # score the agent on the 16 golden questions -> tests/eval_results.md
npm run dev          # local site at http://127.0.0.1:8788
```

Deploying to Cloudflare Pages:

```bash
npx wrangler login
npx wrangler pages project create brent-analyst --production-branch main
npx wrangler kv namespace create RATE_KV            # put the id in wrangler.toml
npx wrangler pages secret put ANTHROPIC_API_KEY --project-name brent-analyst
npx wrangler pages secret put ACCESS_CODE --project-name brent-analyst
npm run deploy -- --branch main
```

On Windows PowerShell, use `npm.cmd` / `npx.cmd` if script execution is disabled.

## Project layout

```
data/brent.json          Brent spot series with provenance and as-of date
data/events.json         curated events table, each with a source URL
src/tools.ts             the five tools (all maths)
src/agent.ts             agent loop, tool definitions, system prompt
functions/api/chat.ts    POST: access code, daily cap, agent; GET: data label
functions/api/prices.ts  GET: price series for the chart
public/index.html        Ask + chart page (vanilla JS + Chart.js)
public/about.html        How it works + About the data
public/styles.css        shared styles, dark and light themes
public/site.js           shared nav, theme toggle, price ticker
scripts/fetch_brent.ts   one-off FRED download
scripts/make_answers.py  independent golden answers (pandas)
scripts/ask.ts           command-line client
tests/tools.test.ts      unit tests
tests/run_eval.ts        LLM evaluation harness
tests/golden.json        golden questions and answers
tests/eval_results.*     latest evaluation results
```

## Cost

Claude Haiku 5.5 at $0.10 / $0.50 per million input / output tokens. A typical question uses about 5,000 input and 250â€“800 output tokens, **about $0.001 per question**. The live site caps usage at 50 questions a day.
