import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const PORT = Number(process.env.PORT ?? 4173);
const ROOT = process.cwd();
const CACHE_TTL_MS = 15 * 60 * 1000;
const cache = new Map();
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
};

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

function validSymbols(raw) {
  return [...new Set(raw.split(",").map((item) => item.trim().toUpperCase()).filter((item) => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(item)))].slice(0, 8);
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

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  if (url.pathname === "/api/market-data") {
    const symbols = validSymbols(url.searchParams.get("symbols") ?? "");
    if (!symbols.length) return json(response, 400, { error: "Provide one to eight valid ticker symbols." });
    try {
      const entries = await Promise.all(symbols.map(async (symbol) => [symbol, await fetchSymbol(symbol)]));
      return json(response, 200, { source: "Yahoo Finance chart endpoint", retrievedAt: new Date().toISOString(), data: Object.fromEntries(entries) });
    } catch (error) {
      return json(response, 502, { error: error instanceof Error ? error.message : "Historical data request failed." });
    }
  }

  const relativePath = url.pathname === "/"
    ? "index.html"
    : url.pathname.endsWith("/")
      ? `${url.pathname.slice(1)}index.html`
      : url.pathname.slice(1);
  const safePath = normalize(relativePath).replace(/^(\.\.([/\\]|$))+/, "");
  try {
    const file = await readFile(join(ROOT, safePath));
    response.writeHead(200, { "content-type": mimeTypes[extname(safePath)] ?? "application/octet-stream", "cache-control": "no-cache" });
    response.end(file);
  } catch {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
});

server.listen(PORT, () => console.log(`Portfolio is running at http://localhost:${PORT}`));
