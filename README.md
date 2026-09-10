# Survival Lab

Survival Lab is a historical-market paper-trading game. It makes a daily paper trade using only known historical data, settles it using the following trading session, and then applies a strict withdrawal rule.

## Campaign rule

1. The campaign starts a session with its carried balance.
2. The strategy uses the selected analysis close and earlier daily candles only.
3. It enters at the next session's open and exits at an intraday stop or close.
4. The user withdraws the balance that existed at the beginning of that session.
5. Only the remaining surplus carries over. A balance below one cent permanently ends the campaign.

The browser requests the `/api/market-data` same-origin endpoint. Vercel serves that route as `api/market-data.mjs`, which fetches and caches daily candles from Yahoo Finance's chart endpoint. If it cannot load data, the UI switches to a clearly labelled generated demonstration dataset; it never presents fallback data as market data.

Once data loads, the browser automatically settles a four-session campaign. Each row records the decision, entry, exit or stop, settlement, withdrawal, and carried balance. A surviving campaign is saved in `localStorage` and restored when the app is reopened; a campaign that reaches zero remains permanently dead. Closing the browser pauses execution, so true unattended daily running would require server-side storage and scheduling.

## Run locally

```bash
npm run dev
```

## Deploy

The app is ready for Vercel. It has no brokerage integration, makes no investment recommendation, and does not claim that the strategy can profit.
