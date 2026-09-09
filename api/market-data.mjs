const CACHE_TTL_MS = 15 * 60 * 1000;
const cache = new Map();

function validSymbols(raw) {
  return [...new Set(String(raw ?? "").split(",").map((item) => item.trim().toUpperCase()).filter((item) => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(item)))].slice(0, 8);
}

async function fetchSymbol(symbol) {
  const existing = cache.get(symbol);
  if (existing && Date.now() - existing.savedAt < CACHE_TTL_MS) return existing.rows;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=18mo&interval=1d&includePrePost=false`;
  const response = await fetch(url, { headers: { "user-agent": "SurvivalLab/0.1 historical-paper-simulator" } });
  if (!response.ok) throw new Error(`${symbol} returned ${response.status}`);
  const payload = await response.json();
  const result = payload?.chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) throw new Error(`${symbol} returned no daily candles`);
  const rows = result.timestamp.map((timestamp, index) => ({
    date: new Date(timestamp * 1000).toISOString().slice(0, 10), open: quote.open[index], high: quote.high[index], low: quote.low[index], close: quote.close[index],
  })).filter((row) => [row.open, row.high, row.low, row.close].every(Number.isFinite));
  if (rows.length < 25) throw new Error(`${symbol} has insufficient daily history`);
  cache.set(symbol, { savedAt: Date.now(), rows });
  return rows;
}

export default async function handler(request, response) {
  const symbols = validSymbols(request.query?.symbols);
  if (!symbols.length) return response.status(400).json({ error: "Provide one to eight valid ticker symbols." });
  try {
    const entries = await Promise.all(symbols.map(async (symbol) => [symbol, await fetchSymbol(symbol)]));
    response.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
    return response.status(200).json({ source: "Yahoo Finance chart endpoint", retrievedAt: new Date().toISOString(), data: Object.fromEntries(entries) });
  } catch (error) {
    return response.status(502).json({ error: error instanceof Error ? error.message : "Historical data request failed." });
  }
}
