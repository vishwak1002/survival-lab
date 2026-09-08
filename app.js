const $ = (selector) => document.querySelector(selector);

const state = {
  prices: new Map(),
  source: "",
  balance: 20,
  initialStake: 20,
  date: null,
  sessions: [],
  alive: true,
  busy: false,
};

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });
const percent = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
const isoDate = (value) => new Date(value).toISOString().slice(0, 10);
const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

function numericInput(selector, fallback, min = 0) {
  const parsed = Number.parseFloat($(selector).value);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

function setBusy(busy) {
  state.busy = busy;
  ["#load-data", "#run-next", "#run-three", "#reset"].forEach((id) => { $(id).disabled = busy; });
}

function setStatus(message, kind = "ready") {
  const dotClass = kind === "loading" ? "loading" : kind === "offline" ? "offline" : kind === "error" ? "error" : "";
  $("#data-status").innerHTML = `<span class="status-dot ${dotClass}"></span>${message}`;
}

function displayDate(date) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sampleSeries(symbol, seedOffset) {
  const start = Date.UTC(2025, 7, 1);
  const rows = [];
  let close = 100 + seedOffset * 18;
  for (let index = 0; index < 285; index += 1) {
    const date = new Date(start + index * 86400000);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    const wave = Math.sin((index + seedOffset * 8) * 0.24) * 0.006 + Math.cos(index * 0.087 + seedOffset) * 0.004;
    const drift = 0.00034 + seedOffset * 0.00002;
    const change = drift + wave;
    const open = close * (1 + Math.sin(index * 0.43 + seedOffset) * 0.003);
    close = Math.max(7, open * (1 + change));
    const span = Math.abs(Math.sin(index * 0.39 + seedOffset)) * 0.011 + 0.003;
    rows.push({ date: isoDate(date), open, high: Math.max(open, close) * (1 + span), low: Math.min(open, close) * (1 - span), close });
  }
  return { symbol, rows };
}

function fallbackPrices(symbols) {
  return new Map(symbols.map((symbol, index) => {
    const series = sampleSeries(symbol, index + 1);
    return [symbol, series.rows];
  }));
}

async function fetchMarketData(symbols) {
  const response = await fetch(`/api/market-data?symbols=${encodeURIComponent(symbols.join(","))}`);
  if (!response.ok) throw new Error(`market data: ${response.status}`);
  const payload = await response.json();
  if (!payload?.data || !Object.keys(payload.data).length) throw new Error("market data: no rows");
  return new Map(Object.entries(payload.data));
}

function latestCommonAnalysisDate(prices) {
  const series = [...prices.values()];
  if (!series.length) return null;
  const latest = Math.min(...series.map((rows) => new Date(`${rows.at(-1).date}T00:00:00Z`).getTime()));
  const base = new Date(latest);
  base.setUTCDate(base.getUTCDate() - 5);
  return isoDate(base);
}

function getDecision(symbol, rows, date) {
  const index = rows.findLastIndex((row) => row.date <= date);
  if (index < 20 || index + 1 >= rows.length) return null;
  const history = rows.slice(0, index + 1);
  const close = history.at(-1).close;
  const close5Ago = history.at(-6).close;
  const sma5 = average(history.slice(-5).map((row) => row.close));
  const sma20 = average(history.slice(-20).map((row) => row.close));
  const fiveDay = (close / close5Ago - 1) * 100;
  const trend = (close / sma20 - 1) * 100;
  const volatility = average(history.slice(-5).map((row) => (row.high - row.low) / row.close));
  const valid = close > sma5 && close > sma20 && fiveDay > 0 && volatility < 0.055;
  const score = fiveDay * 0.65 + trend * 0.35 - volatility * 100;
  return { symbol, index, analysis: rows[index], settlement: rows[index + 1], close, fiveDay, trend, volatility, valid, score };
}

function chooseDecision() {
  if (!state.date) return null;
  const decisions = [...state.prices.entries()].map(([symbol, rows]) => getDecision(symbol, rows, state.date)).filter(Boolean);
  const candidates = decisions.filter((decision) => decision.valid).sort((a, b) => b.score - a.score);
  return { selected: candidates[0] ?? null, inspected: decisions };
}

function renderDecision() {
  if (!state.alive && state.sessions.length) {
    $("#decision-empty").classList.add("hidden");
    $("#decision-content").classList.remove("hidden");
    $("#decision-ticker").textContent = "CLOSED";
    $("#decision-signal").textContent = "CAMPAIGN ENDED";
    $("#decision-signal").className = "signal wait";
    $("#decision-reason").textContent = "The withdrawal rule left no tradeable balance. Reset the campaign to try a different historical close or risk setting.";
    $("#decision-close").textContent = "—";
    $("#decision-momentum").textContent = "—";
    $("#decision-trend").textContent = "—";
    return;
  }
  const result = chooseDecision();
  if (!result) return;
  $("#decision-empty").classList.add("hidden");
  $("#decision-content").classList.remove("hidden");
  if (!result.selected) {
    $("#decision-ticker").textContent = "WAIT";
    $("#decision-signal").textContent = "NO QUALIFIED SETUP";
    $("#decision-signal").className = "signal wait";
    $("#decision-reason").textContent = "No symbol cleared the 5-day momentum, 20-day trend, and volatility filters on this close.";
    $("#decision-close").textContent = "—";
    $("#decision-momentum").textContent = "—";
    $("#decision-trend").textContent = "—";
    return;
  }
  const { selected } = result;
  $("#decision-ticker").textContent = selected.symbol;
  $("#decision-signal").textContent = "LONG SETUP";
  $("#decision-signal").className = "signal";
  $("#decision-reason").textContent = `Ranked first of ${result.inspected.length} symbols: positive short momentum, above its 20-session mean, and contained range.`;
  $("#decision-close").textContent = money.format(selected.close);
  $("#decision-momentum").textContent = percent(selected.fiveDay);
  $("#decision-trend").textContent = percent(selected.trend);
}

function renderBalance() {
  const balance = Math.max(0, state.balance);
  $("#balance-value").textContent = money.format(balance);
  const hasSessions = state.sessions.length > 0;
  const change = state.initialStake === 0 ? 0 : ((balance / state.initialStake) - 1) * 100;
  $("#balance-change").textContent = hasSessions ? `${percent(change)} vs. first stake` : "Initial capital";
  $("#life-label").textContent = state.alive ? "ALIVE" : "DEAD";
  $("#life-label").style.color = state.alive ? "" : "var(--coral)";
  $("#life-label").style.borderColor = state.alive ? "" : "rgba(238,118,93,.55)";
  $("#balance-track-fill").style.width = `${Math.min(100, Math.max(0, balance / Math.max(state.initialStake, 0.01) * 50))}%`;
  $("#required-settlement").textContent = state.alive ? money.format(state.balance * 2) : "—";
}

function renderLedger() {
  const body = $("#ledger-body");
  if (!state.sessions.length) {
    body.innerHTML = '<tr class="empty-row"><td colspan="5">Your campaign ledger will appear here.</td></tr>';
    return;
  }
  body.innerHTML = state.sessions.map((session) => {
    const cls = session.dead ? "outcome-dead" : session.nextBalance >= session.opening ? "outcome-positive" : "outcome-negative";
    return `<tr>
      <td>${displayDate(session.settlementDate)}</td>
      <td>${session.symbol ? `${session.symbol} · ${session.stopHit ? "STOP" : "CLOSE"}` : "CASH · no setup"}</td>
      <td class="${session.pnl >= 0 ? "outcome-positive" : "outcome-negative"}">${money.format(session.settlement)} <small>(${percent(session.returnPct)})</small></td>
      <td>${money.format(session.withdrawal)}</td>
      <td class="${cls}">${session.dead ? "DEAD" : money.format(session.nextBalance)}</td>
    </tr>`;
  }).join("");
}

function currentSettings() {
  return {
    allocation: Math.min(100, numericInput("#allocation", 85, 0)) / 100,
    stopPct: Math.min(30, numericInput("#stop", 2.5, 0)) / 100,
  };
}

function nextAvailableDate(date) {
  const decision = chooseDecision()?.selected;
  if (decision?.settlement?.date) return decision.settlement.date;
  const allDates = [...state.prices.values()].flat().map((row) => row.date).filter((value) => value > date).sort();
  return allDates[0] ?? null;
}

function executeSession() {
  if (!state.alive || !state.date) return false;
  const outcome = chooseDecision();
  const opening = state.balance;
  const { allocation, stopPct } = currentSettings();
  let settlement = opening;
  let symbol = null;
  let stopHit = false;
  let settlementDate = nextAvailableDate(state.date);

  if (outcome?.selected) {
    const { selected } = outcome;
    symbol = selected.symbol;
    settlementDate = selected.settlement.date;
    const allocated = opening * allocation;
    const cash = opening - allocated;
    const units = allocated / selected.settlement.open;
    const stopPrice = selected.settlement.open * (1 - stopPct);
    const exitPrice = selected.settlement.low <= stopPrice ? stopPrice : selected.settlement.close;
    stopHit = selected.settlement.low <= stopPrice;
    const modeledCost = Math.min(0.02, opening * 0.001);
    settlement = roundMoney(Math.max(0, cash + units * exitPrice - modeledCost));
  }

  const withdrawal = opening;
  const nextBalance = roundMoney(Math.max(0, settlement - withdrawal));
  const dead = nextBalance < 0.01;
  const pnl = settlement - opening;
  state.sessions.push({ settlementDate, symbol, stopHit, opening, settlement, withdrawal, nextBalance, pnl, returnPct: opening ? pnl / opening * 100 : 0, dead });
  state.balance = nextBalance;
  state.alive = !dead;
  state.date = settlementDate;
  $("#simulation-date").value = state.date;
  renderBalance();
  renderLedger();
  renderDecision();
  $("#as-of").textContent = `Analysis close: ${displayDate(state.date)}`;
  return !dead;
}

function resetCampaign() {
  state.initialStake = roundMoney(numericInput("#stake", 20, 0.01));
  state.balance = state.initialStake;
  state.sessions = [];
  state.alive = true;
  state.date = $("#simulation-date").value || latestCommonAnalysisDate(state.prices);
  $("#simulation-date").value = state.date ?? "";
  renderBalance();
  renderLedger();
  renderDecision();
}

async function loadData() {
  const symbols = $("#symbols").value.split(",").map((value) => value.trim().toUpperCase()).filter(Boolean).slice(0, 8);
  if (!symbols.length) { setStatus("Enter at least one ticker.", "error"); return; }
  setBusy(true);
  setStatus(`Fetching ${symbols.length} daily price histories…`, "loading");
  try {
    state.prices = await fetchMarketData(symbols);
    state.source = "live";
    setStatus(`Live historical data loaded for ${symbols.join(", ")}.`, "ready");
  } catch (error) {
    state.prices = fallbackPrices(symbols);
    state.source = "offline";
    setStatus("Live feed unavailable — using generated demonstration candles. Do not treat this as market data.", "offline");
  } finally {
    const requestedDate = $("#simulation-date").value;
    const availableDate = latestCommonAnalysisDate(state.prices);
    state.date = requestedDate && requestedDate <= availableDate ? requestedDate : availableDate;
    $("#simulation-date").value = state.date ?? "";
    resetCampaign();
    $("#as-of").textContent = state.date ? `Analysis close: ${displayDate(state.date)} · ${state.source === "live" ? "live historical feed" : "offline demo"}` : "No viable dates";
    setBusy(false);
  }
}

$("#load-data").addEventListener("click", loadData);
$("#reset").addEventListener("click", resetCampaign);
$("#simulation-date").addEventListener("change", () => { if (state.prices.size) resetCampaign(); });
$("#run-next").addEventListener("click", () => {
  if (!state.prices.size) { loadData(); return; }
  executeSession();
});
$("#run-three").addEventListener("click", () => {
  if (!state.prices.size) { loadData(); return; }
  for (let index = 0; index < 3 && state.alive; index += 1) executeSession();
});
$("#stake").addEventListener("change", () => { if (!state.sessions.length) resetCampaign(); });

loadData();
