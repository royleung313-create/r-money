/* R! Money — Step 1 Frontend Application
 * Zero API Keys exposed. Uses localStorage for offline FX cache & currency memory.
 */

const STORAGE_KEYS = {
  theme: "rmoney_theme",
  currency: "rmoney_last_currency",
  city: "rmoney_last_city",
  fxCache: "rmoney_fx_rates_cache"
};

// Fallback FX rates (1 HKD = X Foreign) if offline on very first load
const FALLBACK_RATES_FROM_HKD = {
  HKD: 1,
  JPY: 19.6,
  KRW: 178.0,
  TWD: 4.13,
  THB: 4.40,
  CNY: 0.928,
  USD: 0.1285,
  GBP: 0.1005,
  EUR: 0.1208,
  AUD: 0.198,
  SGD: 0.172,
  CAD: 0.181
};

const state = {
  rules: null,
  market: null,
  ratesFromHKD: { ...FALLBACK_RATES_FROM_HKD },
  fxUpdatedAt: "離線預設",
  selectedCurrency: localStorage.getItem(STORAGE_KEYS.currency) || "JPY",
  selectedCity: localStorage.getItem(STORAGE_KEYS.city) || "",
  activeTaxFactor: 1,
  activeTaxLabel: "基準市場匯率",
  selectedGoldIndex: 0,
  dbsMode: "dbsToMiles",
  tripMultiplier: 1
};

const $ = (id) => document.getElementById(id);

// Generate crisp Apple Touch Icon & Favicon dynamically using Canvas (R! Red Gradient Square)
function generateRLogoIcons() {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 180;
    canvas.height = 180;
    const ctx = canvas.getContext("2d");

    const grad = ctx.createLinearGradient(0, 0, 180, 180);
    grad.addColorStop(0, "#ff3b5c");
    grad.addColorStop(0.55, "#e11d48");
    grad.addColorStop(1, "#b91c1c");

    const r = 42;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.arcTo(180, 0, 180, 180, r);
    ctx.arcTo(180, 180, 0, 180, r);
    ctx.arcTo(0, 180, 0, 0, r);
    ctx.arcTo(0, 0, 180, 0, r);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = "900 96px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("R!", 90, 96);

    const dataUrl = canvas.toDataURL("image/png");
    const appleIcon = document.createElement("link");
    appleIcon.rel = "apple-touch-icon";
    appleIcon.href = dataUrl;
    document.head.appendChild(appleIcon);

    const favIcon = document.createElement("link");
    favIcon.rel = "icon";
    favIcon.href = dataUrl;
    document.head.appendChild(favIcon);
  } catch (e) {
    console.warn("Icon generation skipped", e);
  }
}

// Theme Handling
function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.theme) || "dark";
  applyTheme(saved);
  $("themeBtn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
  });
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(STORAGE_KEYS.theme, theme);
  $("themeIcon").textContent = theme === "dark" ? "☀️" : "🌙";
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = theme === "dark" ? "#0b0f19" : "#f1f5f9";
}

// Tab Switching
function initTabs() {
  const buttons = document.querySelectorAll(".nav-item");
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
}

function switchTab(tabId) {
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
  const panel = $(tabId);
  const btn = document.querySelector(`.nav-item[data-tab="${tabId}"]`);
  if (panel) panel.classList.add("active");
  if (btn) btn.classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Fetch Local JSON Data + Live Free FX Rates
async function loadAppData() {
  const [rulesRes, marketRes] = await Promise.all([
    fetch("./data/static-rules.json"),
    fetch("./data/market.json")
  ]);
  state.rules = await rulesRes.json();
  state.market = await marketRes.json();

  // Load cached FX first for instant UI
  try {
    const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.fxCache) || "null");
    if (cached && cached.rates) {
      state.ratesFromHKD = { ...FALLBACK_RATES_FROM_HKD, ...cached.rates };
      state.fxUpdatedAt = cached.time || "本機快取";
    }
  } catch (_) {}

  // Ensure saved currency is valid
  if (!getCurrencyObj(state.selectedCurrency)) {
    state.selectedCurrency = "JPY";
  }

  renderAllModules();
  await fetchLiveFX();
}

async function fetchLiveFX() {
  $("fxSyncBadge").textContent = "更新匯率中...";
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/HKD");
    if (!res.ok) throw new Error("FX API error");
    const json = await res.json();
    if (json && json.rates) {
      state.ratesFromHKD = { ...FALLBACK_RATES_FROM_HKD, ...json.rates };
      const now = new Date();
      const stamp = `${String(now.getMonth() + 1).padStart(2, "0")}/${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      state.fxUpdatedAt = stamp;
      localStorage.setItem(STORAGE_KEYS.fxCache, JSON.stringify({ rates: json.rates, time: stamp }));
      $("fxSyncBadge").textContent = `匯率即時 · ${stamp}`;
      updateFXView();
      renderPopularQuotes();
      updatePaymentComparison();
      return;
    }
  } catch (err) {
    $("fxSyncBadge").textContent = `離線模式 · ${state.fxUpdatedAt}`;
  }
}

function getCurrencyObj(code) {
  return state.rules.currencies.find((c) => c.code === code);
}

// 1 unit of foreign currency in HKD
function foreignToHKDRate(code) {
  const perHKD = state.ratesFromHKD[code];
  if (!perHKD) return 1;
  return 1 / perHKD;
}

// ==================== TAB 1: 匯率 + 天氣 ====================
function initFXTab() {
  const chipsWrap = $("currencyChips");
  chipsWrap.innerHTML = "";
  state.rules.currencies.forEach((cur) => {
    const btn = document.createElement("button");
    btn.className = "cur-chip" + (cur.code === state.selectedCurrency ? " active" : "");
    btn.dataset.code = cur.code;
    btn.textContent = `${cur.flag} ${cur.code}`;
    btn.addEventListener("click", () => selectCurrency(cur.code));
    chipsWrap.appendChild(btn);
  });

  $("foreignInput").addEventListener("input", () => recalcFromForeign());
  $("hkdInput").addEventListener("input", () => recalcFromHKD());
  $("clearFxBtn").addEventListener("click", () => {
    $("foreignInput").value = "";
    $("hkdInput").value = "";
    $("foreignInput").focus();
  });

  $("citySelect").addEventListener("change", (e) => {
    state.selectedCity = e.target.value;
    localStorage.setItem(STORAGE_KEYS.city, state.selectedCity);
    fetchWeatherForCurrentCity();
  });

  $("jumpToCompareBtn").addEventListener("click", () => {
    const amt = parseFloat($("foreignInput").value) || getCurrencyObj(state.selectedCurrency).defaultAmount;
    $("compareCurrency").value = state.selectedCurrency;
    $("compareAmount").value = amt;
    updatePaymentComparison();
    switchTab("tab-exchange");
  });

  selectCurrency(state.selectedCurrency, true);
}

function selectCurrency(code, isInit = false) {
  state.selectedCurrency = code;
  state.activeTaxFactor = 1;
  state.activeTaxLabel = "基準市場匯率";
  localStorage.setItem(STORAGE_KEYS.currency, code);

  document.querySelectorAll(".cur-chip").forEach((el) => {
    el.classList.toggle("active", el.dataset.code === code);
  });

  const cur = getCurrencyObj(code);
  $("foreignLabel").textContent = `${cur.flag} ${cur.name} ${cur.code}`;
  $("foreignSymbol").textContent = cur.symbol;

  if (!isInit || !$("foreignInput").value) {
    $("foreignInput").value = cur.defaultAmount;
  }

  // Populate quick amount buttons
  const presets = cur.unit >= 1000
    ? [10000, 30000, 50000, 100000]
    : cur.unit >= 100
      ? [500, 1000, 3000, 5000, 10000]
      : [10, 50, 100, 300, 500];

  const qWrap = $("quickAmounts");
  qWrap.innerHTML = "";
  presets.forEach((val) => {
    const b = document.createElement("button");
    b.className = "mini-btn";
    b.textContent = `${cur.symbol}${val.toLocaleString()}`;
    b.addEventListener("click", () => {
      $("foreignInput").value = val;
      recalcFromForeign();
    });
    qWrap.appendChild(b);
  });

  // Populate tax buttons
  const tWrap = $("taxPresets");
  tWrap.innerHTML = "";
  const resetBtn = document.createElement("button");
  resetBtn.className = "chip-btn active";
  resetBtn.textContent = "原價 (無加減)";
  resetBtn.addEventListener("click", () => setTaxFactor(1, "基準市場匯率", resetBtn));
  tWrap.appendChild(resetBtn);

  cur.taxPresets.forEach((p) => {
    const b = document.createElement("button");
    b.className = "chip-btn";
    b.textContent = p.label;
    b.title = p.note;
    b.addEventListener("click", () => setTaxFactor(p.factor, p.note, b));
    tWrap.appendChild(b);
  });

  // Populate cities for weather
  const citySel = $("citySelect");
  citySel.innerHTML = "";
  cur.cities.forEach((c) => {
    const opt = document.createElement("option");
    opt.value = c.name;
    opt.textContent = c.name;
    citySel.appendChild(opt);
  });

  const matchedCity = cur.cities.find((c) => c.name === state.selectedCity);
  citySel.value = matchedCity ? matchedCity.name : cur.cities[0].name;
  state.selectedCity = citySel.value;
  localStorage.setItem(STORAGE_KEYS.city, state.selectedCity);

  updateFXView();
  fetchWeatherForCurrentCity();
}

function setTaxFactor(factor, label, btnEl) {
  state.activeTaxFactor = factor;
  state.activeTaxLabel = label;
  document.querySelectorAll("#taxPresets .chip-btn").forEach((b) => b.classList.remove("active"));
  btnEl.classList.add("active");
  $("taxAppliedHint").textContent = label;
  recalcFromForeign();
}

function updateFXView() {
  const cur = getCurrencyObj(state.selectedCurrency);
  const rate = foreignToHKDRate(cur.code);
  const unitVal = (rate * cur.unit).toFixed(cur.unit === 1 ? 3 : 2);
  $("liveRateLabel").textContent = `${cur.unit} ${cur.code} ≈ ${unitVal} HKD`;
  $("taxAppliedHint").textContent = state.activeTaxLabel;
  recalcFromForeign();
}

function recalcFromForeign() {
  const val = parseFloat($("foreignInput").value);
  if (isNaN(val)) {
    $("hkdInput").value = "";
    return;
  }
  const hkd = val * state.activeTaxFactor * foreignToHKDRate(state.selectedCurrency);
  $("hkdInput").value = hkd.toFixed(2);
}

function recalcFromHKD() {
  const hkd = parseFloat($("hkdInput").value);
  if (isNaN(hkd)) {
    $("foreignInput").value = "";
    return;
  }
  const rate = foreignToHKDRate(state.selectedCurrency);
  const foreign = hkd / (rate * state.activeTaxFactor);
  $("foreignInput").value = foreign >= 100 ? Math.round(foreign) : foreign.toFixed(2);
}

// Weather via Open-Meteo (Free, No API Key)
const WMO_MAP = {
  0: ["☀️", "晴朗"],
  1: ["🌤️", "大致天晴"],
  2: ["⛅", "部分多雲"],
  3: ["☁️", "多雲"],
  45: ["🌫️", "有霧"],
  48: ["🌫️", "濃霧"],
  51: ["🌦️", "微雨"],
  53: ["🌦️", "毛毛雨"],
  61: ["🌧️", "小雨"],
  63: ["🌧️", "中雨"],
  65: ["🌧️", "大雨"],
  71: ["❄️", "小雪"],
  73: ["❄️", "中雪"],
  80: ["🌦️", "驟雨"],
  95: ["⛈️", "雷暴"]
};

async function fetchWeatherForCurrentCity() {
  const cur = getCurrencyObj(state.selectedCurrency);
  const city = cur.cities.find((c) => c.name === state.selectedCity) || cur.cities[0];
  $("weatherDesc").textContent = "更新天氣...";
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code&timezone=auto`;
    const res = await fetch(url);
    const data = await res.json();
    const cw = data.current;
    const [icon, desc] = WMO_MAP[cw.weather_code] || ["🌤️", "多雲"];
    $("weatherIcon").textContent = icon;
    $("weatherDesc").textContent = desc;
    $("weatherTemp").textContent = `${Math.round(cw.temperature_2m)}°C`;
    $("weatherMeta").textContent = `體感 ${Math.round(cw.apparent_temperature)}°C · 濕度 ${cw.relative_humidity_2m}%`;
  } catch (e) {
    $("weatherDesc").textContent = "未能讀取天氣";
    $("weatherTemp").textContent = "--°";
    $("weatherMeta").textContent = "請檢查網絡連線";
  }
}

// ==================== TAB 2: 唱錢 ====================
function initExchangeTab() {
  renderPopularQuotes();

  const changerSel = $("changerCurrencySelect");
  changerSel.innerHTML = "";
  Object.keys(state.market.moneyChangers).forEach((code) => {
    const cur = getCurrencyObj(code);
    const opt = document.createElement("option");
    opt.value = code;
    opt.textContent = cur ? `${cur.flag} ${cur.name} (${code})` : code;
    changerSel.appendChild(opt);
  });
  changerSel.value = state.market.moneyChangers[state.selectedCurrency] ? state.selectedCurrency : "JPY";
  changerSel.addEventListener("change", renderMoneyChangers);
  renderMoneyChangers();

  const compSel = $("compareCurrency");
  compSel.innerHTML = "";
  state.rules.currencies.forEach((cur) => {
    const opt = document.createElement("option");
    opt.value = cur.code;
    opt.textContent = `${cur.flag} ${cur.name} (${cur.code})`;
    compSel.appendChild(opt);
  });
  compSel.value = state.selectedCurrency;
  compSel.addEventListener("change", updatePaymentComparison);
  $("compareAmount").addEventListener("input", updatePaymentComparison);
  updatePaymentComparison();

  // Render Recommended Cards
  const cardList = $("recommendedCardsList");
  cardList.innerHTML = "";
  state.rules.recommendedCards.forEach((c) => {
    const div = document.createElement("div");
    div.className = "info-card";
    div.innerHTML = `
      <div class="compare-top">
        <span class="compare-name">${c.name}</span>
        <span class="best-tag">${c.netHighlight}</span>
      </div>
      <div class="compare-meta">
        外幣手續費：<strong>${c.fee}</strong> ｜ 回贈：<strong>${c.reward}</strong><br/>
        ${c.tip}
      </div>
    `;
    cardList.appendChild(div);
  });
}

function renderPopularQuotes() {
  const grid = $("popularQuotesGrid");
  grid.innerHTML = "";
  const featured = ["JPY", "KRW", "TWD", "CNY", "THB", "USD", "GBP", "EUR"];
  featured.forEach((code) => {
    const cur = getCurrencyObj(code);
    if (!cur) return;
    const rate = foreignToHKDRate(code);
    const displayRate = (rate * cur.unit).toFixed(cur.unit === 1 ? 3 : 2);
    const div = document.createElement("div");
    div.className = "quote-item";
    div.innerHTML = `
      <div class="quote-top">
        <span>${cur.flag} ${cur.name}</span>
        <span class="small-muted">${cur.unit} ${cur.code}</span>
      </div>
      <div class="quote-val">HK$ ${displayRate}</div>
    `;
    div.addEventListener("click", () => {
      selectCurrency(code);
      switchTab("tab-fx");
    });
    grid.appendChild(div);
  });
  $("quoteUpdateLabel").textContent = `基準價 · ${state.fxUpdatedAt}`;
}

function renderMoneyChangers() {
  const code = $("changerCurrencySelect").value;
  const rows = [...(state.market.moneyChangers[code] || [])].sort((a, b) => a.sellHKD - b.sellHKD);
  $("marketSourceNote").textContent = `更新：${state.market.updatedAt} ｜ ${state.market.sourceNote}`;

  const tbody = $("changerTableBody");
  tbody.innerHTML = "";
  rows.forEach((r, idx) => {
    const tr = document.createElement("tr");
    const decimals = r.sellHKD < 0.02 ? 5 : r.sellHKD < 1 ? 4 : 3;
    tr.innerHTML = `
      <td>
        <strong>${r.shop}</strong>${idx === 0 ? '<span class="best-tag">最抵唱</span>' : ''}
        <div class="small-muted">${r.area}</div>
      </td>
      <td><strong>${r.sellHKD.toFixed(decimals)}</strong></td>
      <td class="small-muted">${r.buyHKD.toFixed(decimals)}</td>
      <td><a href="${r.url}" target="_blank" rel="noopener" class="ext-chip">官網</a></td>
    `;
    tbody.appendChild(tr);
  });
}

function updatePaymentComparison() {
  const code = $("compareCurrency").value || "JPY";
  const amount = parseFloat($("compareAmount").value) || 0;
  const baseRate = foreignToHKDRate(code);
  const baseHKD = amount * baseRate;

  // Include best HK cash money changer if available
  const methods = [];
  const changers = state.market.moneyChangers[code];
  if (changers && changers.length > 0) {
    const bestShop = [...changers].sort((a, b) => a.sellHKD - b.sellHKD)[0];
    const cashCost = amount * bestShop.sellHKD;
    methods.push({
      name: `香港唱現金（${bestShop.shop} 參考）`,
      netHKD: cashCost,
      detail: `參考賣出價 ${bestShop.sellHKD} ｜ 免海外刷卡費，適合現金小店。`
    });
  }

  state.rules.paymentMethods.forEach((m) => {
    const gross = baseHKD * (1 + (m.spreadPct + m.fxFeePct) / 100) + m.fixedFeeHKD;
    const rebate = gross * (m.cashbackPct / 100);
    const net = gross - rebate;
    methods.push({
      name: m.name,
      netHKD: net,
      detail: `手續費 ${m.fxFeePct}% + 估算匯差 ${m.spreadPct}%${m.fixedFeeHKD ? ` + HK$${m.fixedFeeHKD}` : ""} − 回贈 ${m.cashbackPct}%｜${m.note}`
    });
  });

  methods.sort((a, b) => a.netHKD - b.netHKD);

  const list = $("paymentCompareList");
  list.innerHTML = "";
  const cheapest = methods[0]?.netHKD || 0;

  methods.forEach((item, idx) => {
    const diff = item.netHKD - cheapest;
    const div = document.createElement("div");
    div.className = "compare-card" + (idx === 0 ? " winner" : "");
    div.innerHTML = `
      <div class="compare-top">
        <span class="compare-name">${item.name}${idx === 0 ? '<span class="best-tag">最抵</span>' : ''}</span>
        <span class="compare-hkd">HK$ ${item.netHKD.toFixed(1)}</span>
      </div>
      <div class="compare-meta">
        ${idx === 0 ? "估算實付最低" : `比最抵貴約 HK$ ${diff.toFixed(1)}`} · ${item.detail}
      </div>
    `;
    list.appendChild(div);
  });
}

// ==================== TAB 3: 定期 ====================
function initDepositTab() {
  ["depCurrency", "depPrincipal", "depRate", "depDuration", "depUnit"].forEach((id) => {
    $(id).addEventListener("input", calcDeposit);
    $(id).addEventListener("change", calcDeposit);
  });

  document.querySelectorAll(".dep-preset").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".dep-preset").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      $("depUnit").value = "months";
      $("depDuration").value = btn.dataset.m;
      calcDeposit();
    });
  });

  $("depFilterCurrency").addEventListener("change", renderBankRates);
  $("depFilterMonths").addEventListener("change", renderBankRates);

  calcDeposit();
  renderBankRates();
}

function calcDeposit() {
  const cur = $("depCurrency").value;
  const principal = parseFloat($("depPrincipal").value) || 0;
  const rate = parseFloat($("depRate").value) || 0;
  const duration = parseFloat($("depDuration").value) || 0;
  const unit = $("depUnit").value;

  const yearDays = (cur === "USD" || cur === "CNY") ? 360 : 365;
  $("basisBadge").textContent = `${yearDays}日制`;

  const approxDays = unit === "months" ? (duration * (yearDays / 12)) : duration;
  const interest = unit === "months"
    ? principal * (rate / 100) * (duration / 12)
    : principal * (rate / 100) * (duration / yearDays);

  const total = principal + interest;
  const daily = approxDays > 0 ? interest / approxDays : 0;

  const fmt = (n) => `${cur} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  $("depInterest").textContent = fmt(interest);
  $("depTotal").textContent = fmt(total);
  $("depDaily").textContent = `${fmt(daily)} / 日`;
}

function renderBankRates() {
  const curFilter = $("depFilterCurrency").value;
  const mFilter = $("depFilterMonths").value;
  const rows = state.market.timeDeposits
    .filter((r) => (curFilter === "ALL" || r.currency === curFilter) && (mFilter === "ALL" || String(r.months) === mFilter))
    .sort((a, b) => b.rate - a.rate);

  const tbody = $("bankRatesBody");
  tbody.innerHTML = "";
  rows.forEach((r) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>
        <strong>${r.bank}</strong> <span class="small-muted">${r.currency}</span>
        <div class="small-muted">${r.minAmount} · ${r.tag}</div>
      </td>
      <td>${r.months} 個月</td>
      <td class="rate-strong">${r.rate.toFixed(2)}%</td>
      <td><span class="mini-btn">代入</span></td>
    `;
    tr.addEventListener("click", () => {
      $("depCurrency").value = r.currency;
      $("depRate").value = r.rate.toFixed(2);
      $("depUnit").value = "months";
      $("depDuration").value = r.months;
      calcDeposit();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    tbody.appendChild(tr);
  });
}

// ==================== TAB 4: 金價 ====================
function initGoldTab() {
  renderGoldCards();
  ["goldMode", "goldWeight", "goldUnit", "goldCommPct", "goldCraft"].forEach((id) => {
    $(id).addEventListener("input", calcGold);
    $(id).addEventListener("change", calcGold);
  });
  calcGold();
}

function renderGoldCards() {
  const grid = $("goldCardsGrid");
  grid.innerHTML = "";
  $("goldUpdatedLabel").textContent = state.market.updatedAt;

  state.market.goldPrices.forEach((g, idx) => {
    const card = document.createElement("div");
    card.className = "gold-card" + (idx === state.selectedGoldIndex ? " selected" : "");
    card.innerHTML = `
      <div class="gold-brand-row">
        <span class="gold-brand">${g.brand}</span>
        <a href="${g.url}" target="_blank" rel="noopener" class="gold-link" onclick="event.stopPropagation()">官網 ↗</a>
      </div>
      <div class="gold-row"><span class="small-muted">999.9 飾金賣出</span><span class="gold-price" style="color:var(--gold)">$${g.jewelrySell.toLocaleString()}</span></div>
      <div class="gold-row"><span class="small-muted">999.9 飾金買入</span><span class="gold-price">$${g.jewelryBuy.toLocaleString()}</span></div>
      <div class="gold-row"><span class="small-muted">金粒賣出 / 買入</span><span class="small-muted">$${g.barSell.toLocaleString()} / $${g.barBuy.toLocaleString()}</span></div>
    `;
    card.addEventListener("click", () => {
      state.selectedGoldIndex = idx;
      renderGoldCards();
      calcGold();
    });
    grid.appendChild(card);
  });
}

function calcGold() {
  const g = state.market.goldPrices[state.selectedGoldIndex] || state.market.goldPrices[0];
  $("goldSelectedBrand").textContent = `${g.brand}參考`;

  const mode = $("goldMode").value;
  const weightVal = parseFloat($("goldWeight").value) || 0;
  const unit = $("goldUnit").value;
  const commPct = parseFloat($("goldCommPct").value) || 0;
  const craft = parseFloat($("goldCraft").value) || 0;

  // Convert to Tael (1 司馬兩 = 10 錢 = 37.429 克)
  let taels = weightVal;
  if (unit === "mace") taels = weightVal / 10;
  if (unit === "gram") taels = weightVal / 37.429;

  const maces = taels * 10;
  const grams = taels * 37.429;
  $("goldWeightEquiv").textContent = `${taels.toFixed(2)} 兩 / ${maces.toFixed(1)} 錢 / ${grams.toFixed(2)} 克`;

  if (mode === "buyFromShop") {
    const base = taels * g.jewelrySell;
    const total = base * (1 + commPct / 100) + craft;
    $("goldEstLabel").textContent = `向 ${g.brand} 買入飾金估算`;
    $("goldBaseVal").textContent = `HK$ ${Math.round(base).toLocaleString()}`;
    $("goldEstTotal").textContent = `HK$ ${Math.round(total).toLocaleString()}`;
  } else {
    const base = taels * g.jewelryBuy;
    $("goldEstLabel").textContent = `${g.brand} 飾金回收參考 (未扣火耗)`;
    $("goldBaseVal").textContent = `HK$ ${Math.round(base).toLocaleString()}`;
    $("goldEstTotal").textContent = `HK$ ${Math.round(base).toLocaleString()}`;
  }
}

// ==================== TAB 5: 哩數 (DBS$) ====================
function initMilesTab() {
  const sel = $("dbsCardSelect");
  sel.innerHTML = "";
  state.rules.dbs.cards.forEach((c) => {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = `${c.name} (DBS$${c.dbsPer1000}=1,000里)`;
    sel.appendChild(opt);
  });

  sel.addEventListener("change", calcDBS);
  $("dbsInput").addEventListener("input", calcDBS);

  document.querySelectorAll("#dbsModeToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#dbsModeToggle .seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.dbsMode = btn.dataset.mode;
      if (state.dbsMode === "dbsToMiles") {
        $("dbsInputLabel").textContent = "輸入現有 DBS$";
        $("dbsInput").value = 480;
      } else {
        $("dbsInputLabel").textContent = "輸入目標飛行哩數";
        $("dbsInput").value = 26000;
      }
      calcDBS();
    });
  });

  document.querySelectorAll(".mini-seg").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".mini-seg").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.tripMultiplier = parseInt(btn.dataset.trip, 10);
      renderMilesDestinations();
    });
  });

  $("milesChartNote").textContent = state.rules.dbs.chartNote;
  calcDBS();
  renderMilesDestinations();
}

function calcDBS() {
  const card = state.rules.dbs.cards.find((c) => c.id === $("dbsCardSelect").value) || state.rules.dbs.cards[0];
  const val = parseFloat($("dbsInput").value) || 0;

  $("dbsRatioBadge").textContent = `DBS$${card.dbsPer1000} = 1,000里`;
  $("dbsEarnRef").textContent = `本地 ${card.earnLocal} · 海外 ${card.earnOverseas}`;
  $("dbsCardNote").textContent = `支援兌換：${state.rules.dbs.programs.join(" / ")}。${card.feeNote}。`;

  let miles = 0;
  if (state.dbsMode === "dbsToMiles") {
    miles = Math.floor((val / card.dbsPer1000) * 1000);
    $("dbsResultLabel").textContent = "可兌換飛行哩數";
    $("dbsResultMain").textContent = `${miles.toLocaleString()} 里`;
  } else {
    miles = val;
    const reqDBS = Math.ceil((val / 1000) * card.dbsPer1000);
    $("dbsResultLabel").textContent = `換 ${val.toLocaleString()} 里需要`;
    $("dbsResultMain").textContent = `DBS$ ${reqDBS.toLocaleString()}`;
  }

  const fee = card.feePer5000 > 0 && miles > 0 ? Math.ceil(miles / 5000) * card.feePer5000 : 0;
  $("dbsFeeOut").textContent = fee === 0 ? "HK$ 0 (豁免)" : `HK$ ${fee.toLocaleString()}`;
}

function renderMilesDestinations() {
  const tbody = $("milesDestBody");
  tbody.innerHTML = "";
  const mult = state.tripMultiplier;

  state.rules.dbs.destinations.forEach((d) => {
    const econ = d.econ * mult;
    const pey = d.pey * mult;
    const biz = d.biz * mult;
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>
        <strong>${d.flag} ${d.cities}</strong>
        <div class="small-muted">${d.region} (${mult === 1 ? "單程" : "來回"})</div>
      </td>
      <td><strong>${econ.toLocaleString()}</strong></td>
      <td class="small-muted">${pey.toLocaleString()}</td>
      <td style="color:var(--gold);font-weight:700">${biz.toLocaleString()}</td>
    `;
    tr.addEventListener("click", () => {
      // Switch converter to target miles mode and fill economy miles
      state.dbsMode = "milesToDbs";
      document.querySelectorAll("#dbsModeToggle .seg-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.mode === "milesToDbs");
      });
      $("dbsInputLabel").textContent = `目標哩數（${d.cities} ${mult === 1 ? "單程" : "來回"}經濟艙）`;
      $("dbsInput").value = econ;
      calcDBS();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    tbody.appendChild(tr);
  });
}

function renderAllModules() {
  initFXTab();
  initExchangeTab();
  initDepositTab();
  initGoldTab();
  initMilesTab();
}

// Bootstrap
document.addEventListener("DOMContentLoaded", () => {
  generateRLogoIcons();
  initTheme();
  initTabs();
  $("refreshBtn").addEventListener("click", fetchLiveFX);
  loadAppData();
});
