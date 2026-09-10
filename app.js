const $ = (selector) => document.querySelector(selector);

const CAMPAIGN_KEY = "survival-lab:campaign:v2";
const CAMPAIGN_SESSIONS = 4;

const state = {
  prices: new Map(),
  source: "",
  symbols: [],
  initialStake: 20,
  balance: 20,
  startDate: null,
  date: null,
  sessions: [],
  alive: true,
  running: false,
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
  state.running = busy;
  ["#load-data", "#reset"].forEach((id) => { $(id).disabled = busy; });
}

function setStatus(message, kind = "ready") {
  const dotClass = kind === "loading" ? "loading" : kind === "offline" ? "offline" : kind === "error" ? "error" : "";
  const status = $("#data-status");
  status.replaceChildren();
  const dot = document.createElement("span");
  dot.className = `status-dot ${dotClass}`;
  status.append(dot, document.createTextNode(message));
}

function displayDate(date) {
  return date ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`)) : "—";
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

function commonDates(prices) {
  let common = null;
  for (const rows of prices.values()) {
    const dates = new Set(rows.map((row) => row.date));
    common = common ? new Set([...common].filter((date) => dates.has(date))) : dates;
  }
  return [...(common ?? [])].sort();
}

function latestCommonAnalysisDate(prices) {
  const dates = commonDates(prices);
  const eligible = dates.filter((_, index) => index >= 20 && index + CAMPAIGN_SESSIONS < dates.length);
  return eligible.at(-1) ?? null;
}

function requestedAnalysisDate(requested) {
  const dates = commonDates(state.prices);
  const eligible = dates.filter((_, index) => index >= 20 && index + CAMPAIGN_SESSIONS < dates.length);
  if (!eligible.length) return null;
  const beforeRequested = requested ? eligible.filter((date) => date <= requested) : eligible;
  return beforeRequested.at(-1) ?? eligible[0];
}

function getDecision(symbol, rows, date) {
  let index = rows.length - 1;
  while (index >= 0 && rows[index].date > date) index -= 1;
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

function currentSettings() {
  return {
    allocation: Math.min(100, numericInput("#allocation", 85, 0)) / 100,
    stopPct: Math.min(30, numericInput("#stop", 2.5, 0)) / 100,
  };
}

function currentSymbols() {
  return $("#symbols").value.split(",").map((value) => value.trim().toUpperCase()).filter(Boolean).slice(0, 8);
}

function campaignSignature(startDate) {
  const { allocation, stopPct } = currentSettings();
  return JSON.stringify({ symbols: state.symbols, startDate, initialStake: state.initialStake, allocation, stopPct });
}

function persistCampaign() {
  if (!state.startDate || !state.symbols.length) return;
  const { allocation, stopPct } = currentSettings();
  const payload = {
    version: 2,
    signature: campaignSignature(state.startDate),
    symbols: state.symbols,
    source: state.source,
    startDate: state.startDate,
    date: state.date,
    initialStake: state.initialStake,
    allocation,
    stopPct,
    balance: state.balance,
    alive: state.alive,
    sessions: state.sessions,
    updatedAt: new Date().toISOString(),
  };
  try { localStorage.setItem(CAMPAIGN_KEY, JSON.stringify(payload)); } catch { /* Storage can be unavailable in private browsing. */ }
}

function readPersistedCampaign(signature) {
  try {
    const raw = localStorage.getItem(CAMPAIGN_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    return saved?.version === 2 && saved.signature === signature && saved.source === state.source && Array.isArray(saved.sessions) ? saved : null;
  } catch { return null; }
}

function nextAvailableDate(date) {
  const selected = chooseDecision()?.selected;
  if (selected?.settlement?.date) return selected.settlement.date;
  return commonDates(state.prices).find((value) => value > date) ?? null;
}

function renderBalance() {
  const balance = Math.max(0, state.balance);
  $("#balance-value").textContent = money.format(balance);
  const hasSessions = state.sessions.length > 0;
  const change = state.initialStake === 0 ? 0 : ((balance / state.initialStake) - 1) * 100;
  $("#balance-change").textContent = hasSessions ? `${percent(change)} vs. first stake` : "Initial capital";
  $("#life-label").textContent = state.alive ? "ALIVE" : "DEAD · PERMANENT";
  $("#life-label").style.color = state.alive ? "" : "var(--coral)";
  $("#life-label").style.borderColor = state.alive ? "" : "rgba(238,118,93,.55)";
  $("#balance-track-fill").style.width = `${Math.min(100, Math.max(0, balance / Math.max(state.initialStake, 0.01) * 50))}%`;
  $("#required-settlement").textContent = state.alive ? money.format(state.balance * 2) : "—";
}

function renderCampaignStatus() {
  const count = state.sessions.length;
  let message = `${count}/${CAMPAIGN_SESSIONS} sessions`;
  if (state.running) message += " · AUTO-RESOLVING";
  else if (!state.alive) message += " · PERMANENT DEATH AT $0.00";
  else if (count >= CAMPAIGN_SESSIONS) message += " · CAMPAIGN SURVIVED";
  else if (count > 0) message += " · SAVED FOR RESUME";
  else message += " · READY";
  $("#campaign-progress").textContent = message;
}

function renderDecision() {
  if (state.sessions.length >= CAMPAIGN_SESSIONS || !state.alive) {
    $("#decision-empty").classList.add("hidden");
    $("#decision-content").classList.remove("hidden");
    $("#decision-ticker").textContent = state.alive ? "DONE" : "CLOSED";
    $("#decision-signal").textContent = state.alive ? "4 SESSIONS SETTLED" : "CAMPAIGN ENDED";
    $("#decision-signal").className = "signal wait";
    $("#decision-reason").textContent = state.alive ? "The four-session historical campaign is complete. Restart to run the same rules from a different close." : "The withdrawal rule left no carried balance. Death at zero is permanent for this campaign.";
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
    $("#decision-reason").textContent = "No symbol cleared the 5-day momentum, 20-day trend, and volatility filters on this close. The withdrawal rule will still be recorded.";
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

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
}

function renderLedger() {
  const body = $("#ledger-body");
  if (!state.sessions.length) {
    body.innerHTML = '<tr class="empty-row"><td colspan="7">The four-session campaign ledger will appear here automatically.</td></tr>';
    return;
  }
  body.innerHTML = state.sessions.map((session, index) => {
    const cls = session.dead ? "outcome-dead" : session.nextBalance >= session.opening ? "outcome-positive" : "outcome-negative";
    const decision = session.symbol ? `${escapeHtml(session.symbol)} · LONG` : "CASH · NO SETUP";
    const exit = session.exitPrice == null ? "—" : `${money.format(session.exitPrice)} · ${session.stopHit ? "STOP" : "CLOSE"}`;
    return `<tr>
      <td><strong>${String(index + 1).padStart(2, "0")}</strong><small>${displayDate(session.analysisDate)}</small></td>
      <td>${decision}<small>${session.symbol ? `Known close ${money.format(session.knownClose)}` : "Filters not cleared"}</small></td>
      <td>${session.entryPrice == null ? "—" : `${money.format(session.entryPrice)}<small>${displayDate(session.entryDate)}</small>`}</td>
      <td>${exit}<small>${session.exitDate ? displayDate(session.exitDate) : "No entry"}</small></td>
      <td class="${session.pnl >= 0 ? "outcome-positive" : "outcome-negative"}">${money.format(session.settlement)}<small>${percent(session.returnPct)}</small></td>
      <td>${money.format(session.withdrawal)}</td>
      <td class="${cls}">${session.dead ? "DEAD AT $0.00" : money.format(session.nextBalance)}</td>
    </tr>`;
  }).join("");
}

function renderAll() {
  renderBalance();
  renderCampaignStatus();
  renderLedger();
  renderDecision();
  $("#simulation-date").value = state.startDate ?? "";
  $("#as-of").textContent = state.startDate ? `Campaign starts ${displayDate(state.startDate)} · ${state.source === "live" ? "live historical feed" : "offline demo"}` : "No viable dates";
}

function executeSession() {
  if (!state.alive || !state.date || state.sessions.length >= CAMPAIGN_SESSIONS) return false;
  const analysisDate = state.date;
  const outcome = chooseDecision();
  const opening = state.balance;
  const { allocation, stopPct } = currentSettings();
  let settlement = opening;
  let symbol = null;
  let stopHit = false;
  let entryDate = null;
  let entryPrice = null;
  let exitDate = null;
  let exitPrice = null;
  let knownClose = null;
  let settlementDate = nextAvailableDate(analysisDate);

  if (outcome?.selected) {
    const { selected } = outcome;
    symbol = selected.symbol;
    knownClose = selected.close;
    settlementDate = selected.settlement.date;
    entryDate = selected.settlement.date;
    entryPrice = selected.settlement.open;
    const allocated = opening * allocation;
    const cash = opening - allocated;
    const units = allocated / entryPrice;
    const stopPrice = entryPrice * (1 - stopPct);
    exitPrice = selected.settlement.low <= stopPrice ? stopPrice : selected.settlement.close;
    stopHit = selected.settlement.low <= stopPrice;
    exitDate = selected.settlement.date;
    const modeledCost = Math.min(0.02, opening * 0.001);
    settlement = roundMoney(Math.max(0, cash + units * exitPrice - modeledCost));
  }

  if (!settlementDate) return false;
  const withdrawal = opening;
  const nextBalance = roundMoney(Math.max(0, settlement - withdrawal));
  const dead = nextBalance < 0.01;
  const pnl = settlement - opening;
  state.sessions.push({ analysisDate, settlementDate, symbol, knownClose, entryDate, entryPrice, exitDate, exitPrice, stopHit, opening, settlement, withdrawal, nextBalance, pnl, returnPct: opening ? pnl / opening * 100 : 0, dead });
  state.balance = nextBalance;
  state.alive = !dead;
  state.date = settlementDate;
  persistCampaign();
  renderAll();
  return !dead;
}

function sleep(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

async function autoRunCampaign() {
  if (state.running || !state.alive || state.sessions.length >= CAMPAIGN_SESSIONS) return;
  setBusy(true);
  renderCampaignStatus();
  for (let index = state.sessions.length; index < CAMPAIGN_SESSIONS && state.alive; index += 1) {
    setStatus(`Automatically settling session ${index + 1} of ${CAMPAIGN_SESSIONS}…`, "loading");
    executeSession();
    await sleep(220);
  }
  setBusy(false);
  persistCampaign();
  if (!state.alive) setStatus("Campaign ended permanently at zero; the full ledger is saved in this browser.", "error");
  else if (state.sessions.length >= CAMPAIGN_SESSIONS) setStatus("Four historical sessions settled automatically; the surviving campaign is saved in this browser.");
  else setStatus("Campaign paused with its current balance saved; reopen to resume.", "offline");
  renderAll();
}

async function beginCampaign(force = false) {
  if (!state.prices.size) return;
  state.initialStake = roundMoney(numericInput("#stake", 20, 0.01));
  state.symbols = currentSymbols();
  state.startDate = requestedAnalysisDate($("#simulation-date").value) ?? latestCommonAnalysisDate(state.prices);
  const signature = campaignSignature(state.startDate);
  const saved = force ? null : readPersistedCampaign(signature);
  if (saved) {
    state.initialStake = saved.initialStake;
    state.balance = saved.balance;
    state.date = saved.date;
    state.sessions = saved.sessions;
    state.alive = saved.alive;
  } else {
    state.balance = state.initialStake;
    state.date = state.startDate;
    state.sessions = [];
    state.alive = true;
    persistCampaign();
  }
  renderAll();
  if (state.alive && state.sessions.length < CAMPAIGN_SESSIONS) await autoRunCampaign();
  else if (state.alive) setStatus("Saved four-session campaign restored from this browser.");
  else setStatus("Saved campaign restored: it died permanently at zero.", "error");
}

function resetCampaign() {
  void beginCampaign(true);
}

async function loadData() {
  const symbols = currentSymbols();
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
  }
  state.symbols = symbols;
  setBusy(false);
  await beginCampaign(false);
}

$("#load-data").addEventListener("click", () => { void loadData(); });
$("#reset").addEventListener("click", resetCampaign);
$("#simulation-date").addEventListener("change", () => { if (state.prices.size) void beginCampaign(true); });
$("#stake").addEventListener("change", () => { if (state.prices.size) void beginCampaign(true); });

loadData();
