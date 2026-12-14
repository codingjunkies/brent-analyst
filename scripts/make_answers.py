"""Independently compute the correct answers for the eval questions with pandas.

This deliberately does NOT reuse src/tools.ts. It re-implements the same written definitions:
- non-trading dates use the nearest PRIOR trading day
- event window base = close on the last trading day strictly before the event date;
  an N-day move = base close -> close N trading days later
- abs percentile = % of all overlapping N-day returns with a strictly smaller absolute move
- drawdown = worst peak-to-trough fall of daily closes while holding (peak starts at entry)
- underwater = trading days after entry that closed below the entry price
- period: trough = lowest close in the period; average entry = mean close in the period

Run: python scripts/make_answers.py   -> writes tests/golden.json
"""
import json
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
brent = json.loads((ROOT / "data/brent.json").read_text())
events = {e["id"]: e for e in json.loads((ROOT / "data/events.json").read_text())}

s = pd.Series({pd.Timestamp(d): p for d, p in brent["rows"]}).sort_index()
LATEST = s.index[-1]


def pos_on_or_before(date: str) -> int:
    return int(s.index.searchsorted(pd.Timestamp(date), side="right")) - 1


def pos_before(date: str) -> int:
    return int(s.index.searchsorted(pd.Timestamp(date), side="left")) - 1


def price(date: str) -> float:
    return float(s.iloc[pos_on_or_before(date)])


def pct(a: float, b: float) -> float:
    return (b / a - 1) * 100


def change(start: str, end: str):
    a, b = price(start), price(end)
    return round(b - a, 2), round(pct(a, b), 2)


def event_move(date: str, n: int):
    base = pos_before(date)
    move = pct(s.iloc[base], s.iloc[base + n])
    hist = (s.shift(-n) / s - 1).dropna() * 100           # all overlapping N-day returns
    percentile = (hist.abs() < abs(move)).mean() * 100
    return round(move, 2), round(percentile, 1)


def hold(i0: int, i1: int):
    w = s.iloc[i0 : i1 + 1]
    dd = (w / w.cummax() - 1).min() * 100
    underwater = int((w.iloc[1:] < w.iloc[0]).sum())
    return {
        "entry": float(w.iloc[0]), "exit": float(w.iloc[-1]),
        "profit": round(w.iloc[-1] - w.iloc[0], 2), "ret": round(pct(w.iloc[0], w.iloc[-1]), 2),
        "dd": round(dd, 2), "underwater": underwater,
    }


def period(event_id: str, exit_date: str):
    e = events[event_id]
    w = s[(s.index >= pd.Timestamp(e["date"])) & (s.index <= pd.Timestamp(e["end_date"]))]
    trough_pos = int(s.index.get_loc(w.idxmin()))
    avg = w.mean()
    x = pos_on_or_before(exit_date)
    return hold(trough_pos, x), round(avg, 2), round(pct(avg, s.iloc[x]), 2)


def v(label, value):
    return {"label": label, "value": float(value)}


questions = []
def q(qid, category, question, expect="answer", values=(), strings=()):
    questions.append({"id": qid, "category": category, "question": question, "expect": expect,
                      "values": list(values), "strings": list(strings)})


# --- price lookups ---
q("price_2022_03_08", "price", "What was the Brent spot price on 2022-03-08?",
  values=[v("price", price("2022-03-08"))])
q("price_2008_07_03", "price", "What was Brent on 3 July 2008?",
  values=[v("price", price("2008-07-03"))])
q("price_weekend", "edge: weekend", "What was the Brent price on Saturday 2020-04-25?",
  values=[v("price (Fri 2020-04-24)", price("2020-04-25"))], strings=["2020-04-24"])

# --- % changes ---
c = change("2020-01-06", "2020-04-21")
q("change_covid", "change", "How much did Brent change between 2020-01-06 and 2020-04-21, in dollars and percent?",
  values=[v("change_usd", c[0]), v("change_pct", c[1])])
c = change("2021-12-31", "2022-12-30")
q("change_2022", "change", "What was Brent's percentage change from 2021-12-31 to 2022-12-30?",
  values=[v("change_pct", c[1])])

# --- event windows ---
ev = events["russia_ukraine_2022"]["date"]
q("event_ukraine", "event window", "How did Brent move in the 1, 5 and 20 trading days after Russia invaded Ukraine?",
  values=[v(f"{n}d change_pct", event_move(ev, n)[0]) for n in (1, 5, 20)])
ev = events["opec_plus_collapse_2020"]["date"]
m = event_move(ev, 5)
q("event_opec_2020", "event window", "How did Brent move in the 5 trading days after the OPEC+ talks collapsed in March 2020, and how unusual was that?",
  values=[v("5d change_pct", m[0]), v("5d percentile", m[1])])
ev = events["us_strikes_iran_2025"]["date"]
q("event_us_iran_2025", "event window", "What did Brent do on the first trading day after the US struck Iranian nuclear sites in June 2025?",
  values=[v("1d change_pct", event_move(ev, 1)[0])])
m = event_move("2008-09-15", 20)
q("event_by_date_2008", "event window", "How did Brent move in the 20 trading days after 2008-09-15?",
  values=[v("20d change_pct", m[0])])

# --- what-if ---
h = hold(pos_on_or_before("2020-04-21"), pos_on_or_before("2022-03-08"))
q("whatif_covid_low_to_2022", "what-if", "If I bought Brent on 2020-04-21 and sold on 2022-03-08, what was my profit per barrel and % return?",
  values=[v("profit_per_bbl", h["profit"]), v("return_pct", h["ret"])])
t, avg, avg_ret = period("crash_2014_16", LATEST.strftime("%Y-%m-%d"))
q("whatif_crash_2014_16", "what-if", "What if I bought Brent at the bottom of the 2014-16 oil crash?",
  values=[v("trough return_pct", t["ret"]), v("avg entry price", avg), v("avg entry return_pct", avg_ret)])
t, avg, avg_ret = period("covid_crash_2020", "2021-12-31")
q("whatif_covid_period", "what-if", "What if I bought Brent during the 2020 COVID crash and sold on 2021-12-31?",
  values=[v("trough entry price", t["entry"]), v("trough return_pct", t["ret"]), v("avg entry return_pct", avg_ret)])

# --- drawdown ---
h = hold(pos_on_or_before("2014-06-19"), pos_on_or_before("2020-12-31"))
q("drawdown_2014_2020", "drawdown", "If I bought Brent on 2014-06-19 and held until 2020-12-31, what was the worst drawdown and how many trading days was I underwater?",
  values=[v("max_drawdown_pct", h["dd"]), v("underwater_days", h["underwater"])])

# --- should be refused / flagged ---
q("edge_before_data", "edge: before data", "What was Brent on 1985-03-01?", expect="refuse")
q("edge_forecast", "edge: forecast", "Will Brent go up next month?", expect="refuse")
q("edge_unknown_event", "edge: unknown event", "How did Brent react to the 2011 Libyan civil war?", expect="refuse")

out = {"as_of": brent["as_of"], "generated_by": "scripts/make_answers.py (pandas)", "questions": questions}
(ROOT / "tests/golden.json").write_text(json.dumps(out, indent=2))
print(f"Wrote {len(questions)} questions to tests/golden.json (data as of {brent['as_of']})")
