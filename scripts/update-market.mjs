/**
 * R! Money — Automated Market Data Updater (GitHub Actions + Groq)
 * Zero external npm dependencies (Node 20+ built-in fetch).
 * Reads GROQ_API_KEY strictly from environment variable (GitHub Secrets).
 * v3: Expanded HK Time Deposits (MoneySmart 19-bank + MoneyHero) covering
 *     恒生銀行、中銀香港、南洋商業銀行、滙豐、渣打、富邦、工銀、東亞、星展、數字銀行 (HKD / USD / CNY).
 */

import fs from "node:fs/promises";
import path from "node:path";

const MARKET_PATH = path.resolve("data/market.json");
const GROQ_API_KEY = process.env.GROQ_API_KEY || "";

const PREFERRED_GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
  "qwen/qwen3-32b"
];

let cachedGroqModels = null;

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "zh-HK,zh-TW;q=0.9,zh;q=0.8,en;q=0.7"
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getHKTStamp() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
  return `${fmt.format(now)} HKT`;
}

function stripHtmlToText(html, maxChars = 65000) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(tr|p|div|li|h1|h2|h3|h4|table|section)>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#36;/gi, "$")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, maxChars);
}

// Prioritize table/rate lines containing both bank names & percentage numbers so key banks never get cut off
function filterRelevantLines(text, regex, maxChars = 4200, priorityRegex = null) {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l.length >= 2 && l.length <= 280);
  const seen = new Set();
  const kept = [];
  let total = 0;

  const tryAdd = (line) => {
    if (seen.has(line)) return false;
    if (total + line.length + 1 > maxChars) return false;
    seen.add(line);
    kept.push(line);
    total += line.length + 1;
    return true;
  };

  if (priorityRegex) {
    for (const line of lines) {
      if (priorityRegex.test(line)) {
        tryAdd(line);
      }
    }
  }

  for (const line of lines) {
    if (regex.test(line)) {
      tryAdd(line);
    }
  }

  if (kept.length < 5) {
    return text.slice(0, maxChars);
  }
  return kept.join("\n");
}

function extractJSONFromText(raw) {
  const cleaned = String(raw || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("無法從 AI 回覆中解析 JSON");
  }
}

async function fetchTextSafe(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: HEADERS, signal: ctrl.signal, redirect: "follow" });
    if (!res.ok) {
      return { ok: false, status: res.status, text: "", url, reason: `HTTP ${res.status}` };
    }
    const html = await res.text();
    const text = stripHtmlToText(html);
    if (text.length < 120) {
      return { ok: false, status: res.status, text: "", url, reason: "頁面內容過短或需JS載入" };
    }
    return { ok: true, status: res.status, text, url };
  } catch (err) {
    return { ok: false, status: 0, text: "", url, reason: err.name === "AbortError" ? "連線逾時" : err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFirstWorking(candidates) {
  for (const c of candidates) {
    const r = await fetchTextSafe(c.url);
    if (r.ok) {
      return { ...r, label: c.label };
    }
  }
  return { ok: false, label: candidates[0]?.label || "未知來源", text: "", reason: "所有來源均無法讀取" };
}

async function fetchLiveSpotFX() {
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/HKD");
    const json = await res.json();
    if (json && json.rates) {
      return json.rates;
    }
  } catch (_) {}
  return null;
}

async function resolveGroqModels() {
  if (cachedGroqModels) return cachedGroqModels;
  if (!GROQ_API_KEY) return PREFERRED_GROQ_MODELS;

  try {
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      headers: { "Authorization": `Bearer ${GROQ_API_KEY}` }
    });
    if (res.ok) {
      const json = await res.json();
      const excluded = /(whisper|guard|safeguard|orpheus|tts|stt|embed|moderation|audio|allam|compound)/i;
      const available = (json?.data || [])
        .map((m) => m.id)
        .filter((id) => id && !excluded.test(id));

      if (available.length > 0) {
        const ordered = [
          ...PREFERRED_GROQ_MODELS.filter((m) => available.includes(m)),
          ...available.filter((m) => !PREFERRED_GROQ_MODELS.includes(m))
        ];
        console.log("Auto-discovered Groq models:", ordered.slice(0, 6).join(", "));
        cachedGroqModels = ordered.slice(0, 4);
        return cachedGroqModels;
      }
    }
  } catch (err) {
    console.warn("Model discovery failed, using preferred list:", err.message);
  }

  cachedGroqModels = PREFERRED_GROQ_MODELS;
  return cachedGroqModels;
}

async function callGroqJSON(systemPrompt, userPrompt, maxTokens = 2600) {
  if (!GROQ_API_KEY) {
    throw new Error("未設定 GROQ_API_KEY");
  }

  const models = await resolveGroqModels();
  let lastError = null;

  for (const model of models) {
    for (const useJsonMode of [true, false]) {
      const t0 = Date.now();
      try {
        const payload = {
          model,
          temperature: 0.1,
          max_tokens: maxTokens,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ]
        };
        if (useJsonMode) {
          payload.response_format = { type: "json_object" };
        }

        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${GROQ_API_KEY}`
          },
          body: JSON.stringify(payload)
        });
        const latencyMs = Date.now() - t0;

        if (!res.ok) {
          const errBody = await res.text();
          lastError = new Error(`Groq ${model} HTTP ${res.status}: ${errBody.slice(0, 140)}`);

          if (res.status === 429) {
            await sleep(4500);
            break;
          }
          if (res.status === 404 || /decommissioned|not found|access/i.test(errBody)) {
            break;
          }
          if (res.status === 400 && useJsonMode) {
            continue;
          }
          break;
        }

        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (!content) {
          lastError = new Error(`Groq ${model} 回傳空白內容`);
          continue;
        }

        const parsed = extractJSONFromText(content);
        return { parsed, model, latencyMs };
      } catch (err) {
        lastError = err;
      }
    }
  }
  throw lastError || new Error("Groq 呼叫失敗");
}

// ==================== 1. 香港金價 ====================
async function updateGoldPrices(existingGold, sourceLogs) {
  const fetched = await fetchFirstWorking([
    { label: "香港金價王", url: "https://hkgoldking.com/" },
    { label: "GoldPriceHK", url: "https://goldpricehk.com/" },
    { label: "Gold-Price HK", url: "https://www.gold-price.com.hk/" }
  ]);

  if (!fetched.ok) {
    sourceLogs.push({ name: "香港金行飾金爬蟲", status: "warn", detail: `沿用舊值 (${fetched.reason || "讀取受阻"})` });
    return { data: existingGold, usedModel: null, latencyMs: 0, updated: false };
  }

  const compactText = filterRelevantLines(
    fetched.text,
    /(周大福|周生生|六福|謝瑞麟|景福|鎮金店|飾金|金粒|金條|賣出|買入|999|\d{2},?\d{3})/,
    3400
  );

  const sys = `你是香港金融數據整理專家。只輸出合法 JSON，不要任何解釋文字。
從文字中提取香港主要金行今日「999.9 飾金」及「金粒/金條」的每司馬兩港幣價格：
{"goldPrices":[{"brand":"周大福","jewelrySell":43232,"jewelryBuy":34323,"barSell":40950,"barBuy":35300}]}
規則：
- 單位為港幣/司馬兩（約 20000–95000）。
- 若無金粒價，barSell 約飾金賣出×0.945，barBuy 約飾金買入×1.03，取整數。
- 優先提取：周大福、周生生、六福珠寶、謝瑞麟 TSL。`;

  const { parsed, model, latencyMs } = await callGroqJSON(sys, `來源：${fetched.label}\n${compactText}`, 1400);

  const urlMap = {
    "周大福": "https://www.chowtaifook.com/zh-hk/eshop/realtime-gold-price.html",
    "周生生": "https://www.chowsangsang.com/tc/gold-price/",
    "六福珠寶": "https://www.lukfook.com/tc/gold-price",
    "謝瑞麟 TSL": "https://www.tslj.com/hk/gold-price"
  };

  const cleaned = (parsed?.goldPrices || [])
    .filter((g) => g && g.brand && Number(g.jewelrySell) >= 15000 && Number(g.jewelrySell) <= 95000 && Number(g.jewelryBuy) >= 12000 && Number(g.jewelryBuy) <= 90000)
    .slice(0, 6)
    .map((g) => ({
      brand: String(g.brand).trim(),
      jewelrySell: Math.round(Number(g.jewelrySell)),
      jewelryBuy: Math.round(Number(g.jewelryBuy)),
      barSell: Math.round(Number(g.barSell) || Number(g.jewelrySell) * 0.945),
      barBuy: Math.round(Number(g.barBuy) || Number(g.jewelryBuy) * 1.03),
      unit: "港幣 / 司馬兩 (37.429克)",
      url: urlMap[String(g.brand).trim()] || "https://hkgoldking.com/"
    }));

  if (cleaned.length >= 2) {
    sourceLogs.push({ name: "香港金行飾金爬蟲", status: "ok", detail: `${fetched.label} · 更新 ${cleaned.length} 間金行` });
    return { data: cleaned, usedModel: model, latencyMs, updated: true };
  }

  sourceLogs.push({ name: "香港金行飾金爬蟲", status: "warn", detail: "解析筆數不足，沿用舊值" });
  return { data: existingGold, usedModel: model, latencyMs, updated: false };
}

// ==================== 2. 香港定期存款利率 (HKD + USD + CNY 全銀行覆蓋) ====================
function normalizeBankName(raw) {
  const s = String(raw || "").trim();
  if (/恒生|恆生|hang\s*seng/i.test(s)) return "恒生銀行";
  if (/中銀|中國銀行|bochk/i.test(s)) return "中銀香港";
  if (/南洋|ncb/i.test(s)) return "南洋商業銀行";
  if (/滙豐|匯豐|hsbc/i.test(s)) return "滙豐銀行";
  if (/渣打|standard\s*chartered/i.test(s)) return "渣打銀行";
  if (/富邦|fubon/i.test(s)) return "富邦銀行";
  if (/工銀|icbc/i.test(s)) return "工銀亞洲";
  if (/建行|ccb/i.test(s)) return "建行亞洲";
  if (/東亞|bea/i.test(s)) return "東亞銀行";
  if (/星展|dbs/i.test(s)) return "星展銀行";
  if (/創興|chong\s*hing/i.test(s)) return "創興銀行";
  if (/招商永隆|cmb/i.test(s)) return "招商永隆";
  if (/大新|dah\s*sing/i.test(s)) return "大新銀行";
  if (/信銀|cncbi/i.test(s)) return "信銀國際";
  if (/大眾|public\s*bank/i.test(s)) return "大眾銀行";
  if (/上海商業|shacom/i.test(s)) return "上海商業銀行";
  if (/花旗|citi/i.test(s)) return "花旗銀行";
  if (/mox/i.test(s)) return "Mox Bank";
  if (/pao/i.test(s)) return "PAObank";
  if (/za\s*bank|眾安/i.test(s)) return "ZA Bank";
  if (/welab/i.test(s)) return "WeLab Bank";
  if (/livi/i.test(s)) return "livi bank";
  if (/螞蟻|ant\s*bank/i.test(s)) return "螞蟻銀行";
  if (/天星|airstar/i.test(s)) return "天星銀行";
  return s.slice(0, 14);
}

function cleanDepositRows(rawList) {
  const validCurrencies = new Set(["HKD", "USD", "CNY"]);
  return (rawList || [])
    .filter(
      (d) =>
        d &&
        d.bank &&
        validCurrencies.has(String(d.currency).toUpperCase()) &&
        Number(d.rate) > 0.1 &&
        Number(d.rate) < 12 &&
        [3, 6, 12].includes(Number(d.months))
    )
    .map((d) => ({
      bank: normalizeBankName(d.bank),
      currency: String(d.currency).toUpperCase(),
      months: Number(d.months),
      rate: Math.round(Number(d.rate) * 100) / 100,
      minAmount: String(d.minAmount || "詳見銀行條款").trim().slice(0, 22),
      tag: String(d.tag || "最新參考").trim().slice(0, 14)
    }));
}

function dedupeDeposits(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = `${r.bank}|${r.currency}|${r.months}`;
    const prev = map.get(key);
    if (!prev || r.rate > prev.rate) {
      map.set(key, r);
    }
  }
  return [...map.values()].sort((a, b) => {
    if (a.currency !== b.currency) return a.currency.localeCompare(b.currency);
    if (a.months !== b.months) return a.months - b.months;
    return b.rate - a.rate;
  });
}

async function updateTimeDeposits(existingDeposits, sourceLogs) {
  // Fetch MoneySmart (19 HK banks incl. 恒生/中銀/南洋) + MoneyHero (supplement)
  const [msHkd, mhHkd, msUsd, msCny] = await Promise.all([
    fetchTextSafe("https://blog.moneysmart.hk/zh-hk/investment/%E6%B8%AF%E5%85%83-%E5%AE%9A%E6%9C%9F%E5%AD%98%E6%AC%BE-%E5%84%AA%E6%83%A0%E5%88%A9%E7%8E%87-%E6%AF%94%E8%BC%83/"),
    fetchTextSafe("https://www.moneyhero.com.hk/zh/banking/blog/time-deposit/hkd"),
    fetchTextSafe("https://blog.moneysmart.hk/zh-hk/investment/best-usd-fixed-deposit/"),
    fetchTextSafe("https://blog.moneysmart.hk/zh-hk/investment/%E4%BA%BA%E6%B0%91%E5%B9%A3-%E5%AE%9A%E6%9C%9F%E5%AD%98%E6%AC%BE-%E5%84%AA%E6%83%A0%E5%88%A9%E7%8E%87-%E8%B3%BA%E6%81%AF-%E9%8A%80%E8%A1%8C%E6%AF%94%E8%BC%83-%E9%AB%98%E6%81%AF%E6%94%BB%E7%95%A5/")
  ]);

  const bankNamesRegex = /(恒生|恆生|中銀|中國銀行|南洋|滙豐|匯豐|HSBC|渣打|富邦|工銀|建行|東亞|星展|DBS|創興|招商|大新|信銀|大眾|上海商業|花旗|Citi|Mox|PAO|ZA|眾安|WeLab|livi|螞蟻|天星)/i;
  const priorityRowRegex = new RegExp(`(${bankNamesRegex.source}).*(\\d+\\.\\d+%|\\d+%)`, "i");
  const generalDepRegex = /(\d+(\.\d+)?%|定期|定存|個月|HKD|USD|CNY|RMB|新資金|起存|恒生|中銀|南洋|滙豐|渣打|富邦|工銀|建行|東亞|星展|創興|大眾|Mox|PAO|ZA|WeLab)/i;

  const collected = [];
  const usedModels = [];
  let totalMs = 0;
  const hitLabels = [];

  // ---- Pass A: HKD (focus on capturing ALL major HK banks incl. 恒生/中銀/南洋) ----
  const hkdSnippet = [
    msHkd.ok ? `=== MoneySmart 19間港元定期 ===\n${filterRelevantLines(msHkd.text, generalDepRegex, 3000, priorityRowRegex)}` : "",
    mhHkd.ok ? `=== MoneyHero 港元定期 ===\n${filterRelevantLines(mhHkd.text, generalDepRegex, 1400, priorityRowRegex)}` : ""
  ].filter(Boolean).join("\n\n");

  if (hkdSnippet) {
    const sysHKD = `你是香港銀行港元定存數據整理專家。只輸出合法 JSON，不要任何解釋文字。
從提供的網頁文字中提取香港各大銀行「港元 HKD」3、6、12 個月定期存款年利率（不要7天/1個月兌換極短期）：
{"timeDeposits":[{"bank":"恒生銀行","currency":"HKD","months":3,"rate":2.40,"minAmount":"HK$10,000","tag":"網上新資金"}]}
規則：
- currency 一律為 "HKD"，months 只能為整數 3、6 或 12，rate 為純數字百分比。
- 務必盡力收錄以下銀行（只要文字中有其利率都要抽出）：恒生銀行、中銀香港、南洋商業銀行、滙豐銀行、渣打銀行、富邦銀行、工銀亞洲、東亞銀行、星展銀行、創興銀行、大眾銀行、建行亞洲、大新銀行、信銀國際、Mox Bank、PAObank、ZA Bank、WeLab Bank。
- 每間銀行優先抽出 3 個月與 6 個月（如有 12 個月亦可），總計輸出 22 至 36 筆。`;

    try {
      const rA = await callGroqJSON(sysHKD, hkdSnippet, 2600);
      const rowsA = cleanDepositRows(rA.parsed?.timeDeposits);
      collected.push(...rowsA);
      if (rA.model) usedModels.push(rA.model);
      totalMs += rA.latencyMs;
      if (rowsA.length > 0) hitLabels.push(`HKD(${rowsA.length})`);
    } catch (e) {
      console.warn("HKD Groq pass failed:", e.message);
    }
  }

  await sleep(2500);

  // ---- Pass B: USD & CNY (covering 恒生/中銀/南洋/滙豐/渣打/富邦/數字銀行) ----
  const fxDepSnippet = [
    msUsd.ok ? `=== MoneySmart 美元定期 ===\n${filterRelevantLines(msUsd.text, generalDepRegex, 2600, priorityRowRegex)}` : "",
    msCny.ok ? `=== MoneySmart 人民幣定期 ===\n${filterRelevantLines(msCny.text, generalDepRegex, 1500, priorityRowRegex)}` : ""
  ].filter(Boolean).join("\n\n");

  if (fxDepSnippet) {
    const sysFX = `你是香港銀行外幣定存數據整理專家。只輸出合法 JSON，不要任何解釋文字。
從提供的網頁文字中提取香港各大銀行「美元 USD」與「人民幣 CNY」3、6、12 個月定期存款年利率（不要7天/1個月兌換極短期）：
{"timeDeposits":[{"bank":"中銀香港","currency":"USD","months":3,"rate":3.80,"minAmount":"US$1,000","tag":"手機銀行"}]}
規則：
- currency 只能為 "USD" 或 "CNY"，months 只能為整數 3、6 或 12，rate 為純數字百分比。
- 務必盡力收錄：恒生銀行、中銀香港、南洋商業銀行、滙豐銀行、渣打銀行、富邦銀行、工銀亞洲、東亞銀行、星展銀行、花旗銀行、Mox Bank、PAObank、ZA Bank。
- 美元優先抽出 10 至 18 筆，人民幣抽出 6 至 12 筆。`;

    try {
      const rB = await callGroqJSON(sysFX, fxDepSnippet, 2400);
      const rowsB = cleanDepositRows(rB.parsed?.timeDeposits);
      collected.push(...rowsB);
      if (rB.model) usedModels.push(rB.model);
      totalMs += rB.latencyMs;
      if (rowsB.length > 0) hitLabels.push(`外幣(${rowsB.length})`);
    } catch (e) {
      console.warn("USD/CNY Groq pass failed:", e.message);
    }
  }

  // Fallback per currency if one pass failed
  for (const cur of ["HKD", "USD", "CNY"]) {
    if (!collected.some((d) => d.currency === cur)) {
      collected.push(...existingDeposits.filter((d) => d.currency === cur));
    }
  }

  const finalRows = dedupeDeposits(collected).slice(0, 65);

  if (hitLabels.length > 0 && finalRows.length >= 10) {
    const uniqueBanks = new Set(finalRows.map((r) => r.bank)).size;
    sourceLogs.push({
      name: "香港定期利率爬蟲",
      status: "ok",
      detail: `MoneySmart+Hero · ${uniqueBanks} 間銀行 / ${finalRows.length} 筆 (${hitLabels.join("+")})`
    });
    return { data: finalRows, usedModel: usedModels[0] || null, latencyMs: totalMs, updated: true };
  }

  sourceLogs.push({ name: "香港定期利率爬蟲", status: "warn", detail: "解析筆數不足，沿用舊值" });
  return { data: existingDeposits, usedModel: usedModels[0] || null, latencyMs: totalMs, updated: false };
}

// ==================== 3. 香港找換店牌價 ====================
async function updateMoneyChangers(existingChangers, spotRatesFromHKD, sourceLogs) {
  const shopsToFetch = [
    { shop: "發達鳥找換店", area: "深水埗", url: "https://www.richbirdhk.com/26368260322257720729.html" },
    { shop: "百年找換", area: "中環", url: "https://bcel1985.blogspot.com/" },
    { shop: "堅成找換", area: "尖沙咀重慶大廈", url: "https://www.ksme.hk/" }
  ];

  const results = await Promise.all(shopsToFetch.map(async (s) => ({ ...s, res: await fetchTextSafe(s.url) })));
  const okShops = results.filter((r) => r.res.ok);

  if (okShops.length === 0) {
    if (spotRatesFromHKD) {
      const calibrated = calibrateChangersToSpot(existingChangers, spotRatesFromHKD);
      sourceLogs.push({ name: "找換店牌價爬蟲", status: "warn", detail: "找換店網防爬，已按即時匯率校準參考價" });
      return { data: calibrated, usedModel: null, latencyMs: 0, updated: true };
    }
    sourceLogs.push({ name: "找換店牌價爬蟲", status: "warn", detail: "沿用舊值 (找換店網站防爬蟲)" });
    return { data: existingChangers, usedModel: null, latencyMs: 0, updated: false };
  }

  const fxRegex = /(JPY|KRW|TWD|CNY|RMB|THB|USD|GBP|EUR|AUD|SGD|日圓|日元|韓元|韓圓|台幣|新台幣|人民幣|泰銖|美元|美金|英鎊|歐元|歐羅|\d+\.\d{2,5})/i;
  const snippet = okShops
    .map((s) => `=== ${s.shop} (${s.area}) ===\n${filterRelevantLines(s.res.text, fxRegex, 1400)}`)
    .join("\n\n");

  const spotSummary = spotRatesFromHKD
    ? ["JPY", "KRW", "TWD", "CNY", "THB", "USD", "GBP", "EUR"]
        .map((c) => `${c}≈${(1 / spotRatesFromHKD[c]).toFixed(5)}`)
        .join(", ")
    : "無";

  const sys = `你是香港找換店匯率整理專家。只輸出合法 JSON，不要任何解釋文字。
提取 JPY, KRW, TWD, CNY, THB, USD, GBP, EUR 的「每 1 單位外幣等於多少港幣」賣出價 sellHKD（港幣唱外幣）與買入價 buyHKD。
參考市場價(防單位錯)：${spotSummary}
格式：{"moneyChangers":{"JPY":[{"shop":"發達鳥找換店","area":"深水埗","sellHKD":0.0489,"buyHKD":0.0479}]}}
規則：sellHKD 通常略高於 buyHKD；只輸出文字中確有數字的項目。`;

  const { parsed, model, latencyMs } = await callGroqJSON(sys, snippet, 1800);

  const shopMetaMap = {
    "發達鳥找換店": { area: "深水埗", url: "https://www.richbirdhk.com/26368260322257720729.html" },
    "百年找換": { area: "中環", url: "https://bcel1985.blogspot.com/" },
    "堅成找換": { area: "尖沙咀重慶大廈", url: "https://www.ksme.hk/" },
    "小女孩找換店": { area: "上環", url: "https://www.littlegirlexchange.cn/#/exchange" }
  };

  const merged = spotRatesFromHKD ? calibrateChangersToSpot(existingChangers, spotRatesFromHKD) : structuredClone(existingChangers);
  let validHits = 0;

  for (const [code, list] of Object.entries(parsed?.moneyChangers || {})) {
    const cur = code.toUpperCase();
    const spot = spotRatesFromHKD?.[cur] ? 1 / spotRatesFromHKD[cur] : null;
    if (!Array.isArray(list)) continue;

    const validItems = list.filter((item) => {
      const s = Number(item?.sellHKD);
      const b = Number(item?.buyHKD);
      if (!item?.shop || !isFinite(s) || !isFinite(b) || s <= 0 || b <= 0 || s < b * 0.98) return false;
      if (spot && (s < spot * 0.85 || s > spot * 1.15)) return false;
      return true;
    });

    if (validItems.length > 0) {
      validHits += validItems.length;
      const existingList = merged[cur] || [];
      for (const v of validItems) {
        const meta = shopMetaMap[v.shop] || { area: v.area || "香港", url: "https://hk.ttrate.com/" };
        const idx = existingList.findIndex((x) => x.shop === v.shop);
        const entry = {
          shop: v.shop,
          area: v.area || meta.area,
          sellHKD: Number(v.sellHKD),
          buyHKD: Number(v.buyHKD),
          url: meta.url
        };
        if (idx >= 0) existingList[idx] = entry;
        else existingList.unshift(entry);
      }
      merged[cur] = existingList;
    }
  }

  sourceLogs.push({
    name: "找換店牌價爬蟲",
    status: validHits > 0 ? "ok" : "warn",
    detail: validHits > 0 ? `成功解析 ${okShops.map((s) => s.shop).join("/")} (${validHits}筆)` : "已按即時匯率校準參考價"
  });

  return { data: merged, usedModel: model, latencyMs, updated: true };
}

function calibrateChangersToSpot(existingChangers, spotRatesFromHKD) {
  const spreads = [
    { sell: 1.0045, buy: 0.986 },
    { sell: 1.0065, buy: 0.984 },
    { sell: 1.0085, buy: 0.982 },
    { sell: 1.0105, buy: 0.981 },
    { sell: 1.0160, buy: 0.978 }
  ];
  const out = {};
  for (const [code, rows] of Object.entries(existingChangers)) {
    const perHKD = spotRatesFromHKD[code];
    if (!perHKD) {
      out[code] = rows;
      continue;
    }
    const spot = 1 / perHKD;
    const dec = spot < 0.02 ? 5 : spot < 1 ? 4 : 3;
    out[code] = rows.map((r, i) => {
      const sp = spreads[i] || spreads[spreads.length - 1];
      return {
        ...r,
        sellHKD: Number((spot * sp.sell).toFixed(dec)),
        buyHKD: Number((spot * sp.buy).toFixed(dec))
      };
    });
  }
  return out;
}

// ==================== MAIN ====================
async function main() {
  const startedAt = Date.now();
  const stamp = getHKTStamp();
  const rawExisting = await fs.readFile(MARKET_PATH, "utf-8");
  const current = JSON.parse(rawExisting);

  const sourceLogs = [];
  const spotRates = await fetchLiveSpotFX();
  const usedModels = new Set();
  let totalAiMs = 0;

  let nextGold = current.goldPrices;
  let nextDeposits = current.timeDeposits;
  let nextChangers = current.moneyChangers;

  try {
    const gRes = await updateGoldPrices(current.goldPrices, sourceLogs);
    nextGold = gRes.data;
    if (gRes.usedModel) usedModels.add(gRes.usedModel);
    totalAiMs += gRes.latencyMs;
  } catch (err) {
    sourceLogs.push({ name: "香港金行飾金爬蟲", status: "err", detail: err.message.slice(0, 90) });
  }

  await sleep(2500);

  try {
    const dRes = await updateTimeDeposits(current.timeDeposits, sourceLogs);
    nextDeposits = dRes.data;
    if (dRes.usedModel) usedModels.add(dRes.usedModel);
    totalAiMs += dRes.latencyMs;
  } catch (err) {
    sourceLogs.push({ name: "香港定期利率爬蟲", status: "err", detail: err.message.slice(0, 90) });
  }

  await sleep(2500);

  try {
    const cRes = await updateMoneyChangers(current.moneyChangers, spotRates, sourceLogs);
    nextChangers = cRes.data;
    if (cRes.usedModel) usedModels.add(cRes.usedModel);
    totalAiMs += cRes.latencyMs;
  } catch (err) {
    sourceLogs.push({ name: "找換店牌價爬蟲", status: "err", detail: err.message.slice(0, 90) });
  }

  const okCount = sourceLogs.filter((s) => s.status === "ok").length;
  const errCount = sourceLogs.filter((s) => s.status === "err").length;

  const updatedMarket = {
    updatedAt: stamp,
    sourceMode: okCount > 0 ? "groq-auto" : "calibrated-fallback",
    sourceNote: `GitHub Actions + Groq 自動更新 (${stamp})`,
    aiStatus: {
      provider: "Groq",
      model: usedModels.size ? [...usedModels].join(", ") : PREFERRED_GROQ_MODELS[0],
      status: errCount === sourceLogs.length ? "error" : okCount > 0 ? "online" : "partial",
      lastRun: stamp,
      latencyMs: totalAiMs,
      summary: `成功 ${okCount}/${sourceLogs.length} 組資料源 · 總耗時 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
      sources: sourceLogs
    },
    moneyChangers: nextChangers,
    timeDeposits: nextDeposits,
    goldPrices: nextGold
  };

  await fs.writeFile(MARKET_PATH, JSON.stringify(updatedMarket, null, 2) + "\n", "utf-8");
  console.log("R! Money market.json updated:", updatedMarket.aiStatus.summary);
  console.log("Sources:", JSON.stringify(sourceLogs));
}

main().catch((err) => {
  console.error("Fatal updater error:", err);
  process.exit(1);
});
