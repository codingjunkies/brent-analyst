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

**Totals:** correct: 13, correctly refused: 3. Model claude-haiku-5-5, data as of 2026-12-08, est. cost $0.0113.
