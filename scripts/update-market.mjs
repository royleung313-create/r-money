/**
 * R! Money — Automated Market Data Updater (GitHub Actions + Groq)
 * v5:
 * - Preserves exact HTML table columns (empty cells kept as "-", blank first-cell rows inherit bank above)
 * - 3 separate Groq passes for HKD / USD / CNY time deposits using StashAway HK + FlyAsia + MoneyHero + MoneySmart
 * - Covers 15+ HK banks across HKD, USD, and CNY (incl. 恒生, 中銀, 南洋, 滙豐, 渣打, 富邦, 東亞, 工銀, 星展, 大眾, 招商永隆, 上海商業, 數字銀行)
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

function decodeEntities(str) {
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#36;/gi, "$")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function stripTagsInline(fragment) {
  return decodeEntities(
    fragment
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

// Column-preserving HTML <table> extractor:
// Keeps empty cells as "-" so 7日 | 1月 | 3月 | 6月 | 1年 columns NEVER shift left!
// Also carries forward the bank name when a multi-tier row leaves column 0 empty.
function extractTablesToLines(html) {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");

  const rows = [];
  const tableRegex = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let tMatch;

  while ((tMatch = tableRegex.exec(cleaned)) !== null) {
    const tBody = tMatch[1];
    const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let trMatch;
    let lastFirstCell = "";

    while ((trMatch = trRegex.exec(tBody)) !== null) {
      const trBody = trMatch[1];
      const cells = [];
      const cellRegex = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
      let cellMatch;
      while ((cellMatch = cellRegex.exec(trBody)) !== null) {
        cells.push(stripTagsInline(cellMatch[1]));
      }
      if (cells.length < 2) continue;

      // Carry forward bank name on continuation rows where col 0 is blank
      if (cells[0]) {
        lastFirstCell = cells[0];
      } else if (lastFirstCell) {
        cells[0] = lastFirstCell;
      }

      const normalized = cells.map((c) => (c ? c : "-"));
      const line = normalized.join(" | ");
      if (line.length <= 320) rows.push(line);
    }
  }
  return rows;
}

function stripHtmlToText(html, maxChars = 80000) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<\/(tr|p|div|li|h1|h2|h3|h4|table|section)>/gi, "\n")
      .replace(/<\/(td|th)>/gi, " | ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, maxChars);
}

// Build compact prompt text keeping table headers + bank data rows intact
function buildCompactSnippet(fetched, regex, maxChars = 3600, priorityRegex = null) {
  const seen = new Set();
  const kept = [];
  let total = 0;

  const tryAdd = (line) => {
    const t = line.trim();
    if (t.length < 3 || t.length > 300) return false;
    if (seen.has(t)) return false;
    if (total + t.length + 1 > maxChars) return false;
    seen.add(t);
    kept.push(t);
    total += t.length + 1;
    return true;
  };

  // 1. Keep table header rows + priority bank/rate rows in original table order!
  if (fetched.tableRows?.length) {
    const headerRe = /(銀行|bank|3\s*個月|3\s*月|6\s*個月|6\s*月|12\s*個月|1\s*年|最低存款|起存)/i;
    for (const row of fetched.tableRows) {
      if (headerRe.test(row) || (priorityRegex && priorityRegex.test(row))) {
        tryAdd(row);
      }
    }
    for (const row of fetched.tableRows) {
      if (regex.test(row)) tryAdd(row);
    }
  }

  // 2. Supplement with body lines if table rows were sparse
  if (total < maxChars * 0.65) {
    const lines = (fetched.text || "").split("\n");
    if (priorityRegex) {
      for (const line of lines) {
        if (priorityRegex.test(line)) tryAdd(line);
      }
    }
    for (const line of lines) {
      if (regex.test(line)) tryAdd(line);
    }
  }

  if (kept.length < 4) {
    return (fetched.text || "").slice(0, maxChars);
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
    throw new Error("AI 回覆非完整 JSON (可能截斷)");
  }
}

async function fetchPageSafe(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: HEADERS, signal: ctrl.signal, redirect: "follow" });
    if (!res.ok) {
      return { ok: false, status: res.status, text: "", tableRows: [], url, reason: `HTTP ${res.status}` };
    }
    const html = await res.text();
    const tableRows = extractTablesToLines(html);
    const text = stripHtmlToText(html);
    if (text.length < 120) {
      return { ok: false, status: res.status, text: "", tableRows: [], url, reason: "頁面內容過短或需JS" };
    }
    return { ok: true, status: res.status, text, tableRows, url };
  } catch (err) {
    return { ok: false, status: 0, text: "", tableRows: [], url, reason: err.name === "AbortError" ? "連線逾時" : err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFirstWorking(candidates) {
  for (const c of candidates) {
    const r = await fetchPageSafe(c.url);
    if (r.ok) return { ...r, label: c.label };
  }
  return { ok: false, label: candidates[0]?.label || "未知來源", text: "", tableRows: [], reason: "所有來源均無法讀取" };
}

async function fetchLiveSpotFX() {
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/HKD");
    const json = await res.json();
    if (json && json.rates) return json.rates;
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
    console.warn("Model discovery failed:", err.message);
  }

  cachedGroqModels = PREFERRED_GROQ_MODELS;
  return cachedGroqModels;
}

async function callGroqJSON(systemPrompt, userPrompt, maxTokens = 4096) {
  if (!GROQ_API_KEY) {
    throw new Error("未設定 GROQ_API_KEY");
  }

  const models = await resolveGroqModels();
  let lastError = null;

  for (const model of models) {
    const isReasoningModel = /(gpt-oss|qwen3|deepseek-r1)/i.test(model);
    const attempts = isReasoningModel
      ? [
          { jsonMode: true, lowReasoning: true },
          { jsonMode: false, lowReasoning: true },
          { jsonMode: true, lowReasoning: false }
        ]
      : [
          { jsonMode: true, lowReasoning: false },
          { jsonMode: false, lowReasoning: false }
        ];

    for (const opt of attempts) {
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
        if (opt.jsonMode) payload.response_format = { type: "json_object" };
        if (opt.lowReasoning) payload.reasoning_effort = "low";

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
          lastError = new Error(`Groq ${model} HTTP ${res.status}: ${errBody.slice(0, 120)}`);

          if (res.status === 429) {
            await sleep(5000);
            break;
          }
          if (res.status === 404 || /decommissioned|not found|access/i.test(errBody)) {
            break;
          }
          if (res.status === 400) {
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

  const compactText = buildCompactSnippet(
    fetched,
    /(周大福|周生生|六福|謝瑞麟|景福|鎮金店|飾金|金粒|金條|賣出|買入|999|\d{2},?\d{3})/,
    3000
  );

  const sys = `你是香港金融數據整理專家。只輸出合法 JSON，不要任何解釋文字。
從文字中提取香港主要金行今日「999.9 飾金」及「金粒/金條」每司馬兩港幣價格：
{"goldPrices":[{"brand":"周大福","jewelrySell":43232,"jewelryBuy":34323,"barSell":40950,"barBuy":35300}]}
規則：
- 單位為港幣/司馬兩（約 20000–95000）。
- 若無金粒價，barSell 約飾金賣出×0.945，barBuy 約飾金買入×1.03，取整數。
- 優先提取：周大福、周生生、六福珠寶、謝瑞麟 TSL。`;

  const { parsed, model, latencyMs } = await callGroqJSON(sys, `來源：${fetched.label}\n${compactText}`, 2048);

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

// ==================== 2. 香港定期存款利率 (HKD / USD / CNY 獨立三轉全銀行覆蓋) ====================
function normalizeBankName(raw) {
  const s = String(raw || "").trim();
  if (/恒生|恆生|hang\s*seng/i.test(s)) return "恒生銀行";
  if (/中銀|中國銀行|bochk/i.test(s)) return "中銀香港";
  if (/南洋|南商|ncb/i.test(s)) return "南洋商業銀行";
  if (/滙豐|匯豐|hsbc/i.test(s)) return "滙豐銀行";
  if (/渣打|standard\s*chartered/i.test(s)) return "渣打銀行";
  if (/富邦|fubon/i.test(s)) return "富邦銀行";
  if (/工銀|工商銀行|icbc/i.test(s)) return "工銀亞洲";
  if (/建行|建設銀行|ccb/i.test(s)) return "建行亞洲";
  if (/東亞|bea/i.test(s)) return "東亞銀行";
  if (/星展|dbs/i.test(s)) return "星展銀行";
  if (/創興|chong\s*hing/i.test(s)) return "創興銀行";
  if (/招商永隆|永隆|cmb/i.test(s)) return "招商永隆";
  if (/大新|dah\s*sing/i.test(s)) return "大新銀行";
  if (/信銀|cncbi/i.test(s)) return "信銀國際";
  if (/大眾|public\s*bank/i.test(s)) return "大眾銀行";
  if (/上海商業|shacom/i.test(s)) return "上海商業銀行";
  if (/花旗|citi/i.test(s)) return "花旗銀行";
  if (/集友|chiyu/i.test(s)) return "集友銀行";
  if (/交銀|交通銀行/i.test(s)) return "交通銀行";
  if (/華僑|ocbc/i.test(s)) return "華僑銀行";
  if (/富融|fusion/i.test(s)) return "富融銀行";
  if (/mox/i.test(s)) return "Mox Bank";
  if (/pao|平安/i.test(s)) return "PAObank";
  if (/za\s*bank|眾安/i.test(s)) return "ZA Bank";
  if (/welab|匯立/i.test(s)) return "WeLab Bank";
  if (/livi/i.test(s)) return "livi bank";
  if (/螞蟻|ant\s*bank/i.test(s)) return "螞蟻銀行";
  if (/天星|airstar|elebank|大象/i.test(s)) return "天星/EleBank";
  return s.slice(0, 14);
}

function cleanDepositRows(rawList, defaultCurrency = null) {
  const validCurrencies = new Set(["HKD", "USD", "CNY"]);
  return (rawList || [])
    .filter((d) => {
      if (!d || !d.bank) return false;
      const cur = String(d.currency || defaultCurrency || "").toUpperCase();
      const rate = Number(d.rate);
      const months = Number(d.months);
      return validCurrencies.has(cur) && rate > 0.1 && rate < 10 && [3, 6, 12].includes(months);
    })
    .map((d) => ({
      bank: normalizeBankName(d.bank),
      currency: String(d.currency || defaultCurrency).toUpperCase(),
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
  // Fetch StashAway HK (clean weekly 15-17 bank tables for HKD, USD, RMB) + MoneyHero + FlyAsia (26-bank RMB) + 10Life
  const [saHkd, mhHkd, saUsd, mhUsd, saCny, faCny, mhCny] = await Promise.all([
    fetchPageSafe("https://www.stashaway.hk/zh-HK/r/best-hkd-time-deposit-interest-rates-and-offers"),
    fetchPageSafe("https://www.moneyhero.com.hk/zh/banking/blog/time-deposit/hkd"),
    fetchPageSafe("https://www.stashaway.hk/zh-HK/r/best-usd-time-deposit-interest-rates-and-offers"),
    fetchPageSafe("https://www.moneyhero.com.hk/zh/banking/blog/%E7%BE%8E%E5%85%83%E5%AE%9A%E6%9C%9F%E5%AD%98%E6%AC%BE-%E5%88%A9%E7%8E%87-%E5%84%AA%E6%83%A0%E6%AF%94%E8%BC%83"),
    fetchPageSafe("https://www.stashaway.hk/zh-HK/r/best-rmb-time-deposit-interest-rates-and-offers"),
    fetchPageSafe("https://www.flyasia.co/time-deposit/rmb/"),
    fetchPageSafe("https://www.moneyhero.com.hk/zh/banking/blog/%E4%BA%BA%E6%B0%91%E5%B9%A3-%E5%AE%9A%E6%9C%9F%E5%AD%98%E6%AC%BE-%E5%88%A9%E6%81%AF%E5%84%AA%E6%83%A0%E5%A4%A7%E6%AF%94%E4%BD%B5")
  ]);

  const bankRe = /(恒生|恆生|中銀|中國銀行|南洋|南商|滙豐|匯豐|HSBC|渣打|富邦|工銀|工商|建行|東亞|星展|DBS|創興|招商|永隆|大新|信銀|大眾|上海商業|花旗|集友|交銀|華僑|富融|Mox|PAO|平安|ZA|眾安|WeLab|匯立|livi|螞蟻|天星|EleBank|大象)/i;
  const priorityRe = new RegExp(`(${bankRe.source}).*(\\d+(?:\\.\\d+)?%)`, "i");
  const generalRe = /(\d+(\.\d+)?%|定期|定存|個月|1\s*年|最低存款|起存|恒生|恆生|中銀|中國銀行|南洋|滙豐|渣打|富邦|工銀|東亞|星展|創興|招商|上海商業|大眾|富融|Mox|PAO|ZA|眾安|WeLab|天星)/i;

  const collected = [];
  const usedModels = [];
  const hitLabels = [];
  const passErrors = [];
  let totalMs = 0;

  // ---- Pass 1: HKD (Dedicated) ----
  const hkdParts = [];
  if (saHkd.ok) hkdParts.push("=== StashAway 港元定期表 ===\n" + buildCompactSnippet(saHkd, generalRe, 2800, priorityRe));
  if (mhHkd.ok) hkdParts.push("=== MoneyHero 港元定期表 ===\n" + buildCompactSnippet(mhHkd, generalRe, 2000, priorityRe));

  if (hkdParts.length > 0) {
    const sysHKD = `你是香港銀行「港元 HKD」定期存款表格提取器。只輸出合法 JSON，不要任何解釋。
表格通常按「銀行 | 7日 | 1月 | 3月 | 6月 | 1年 | 最低存款額」排列，請務必對準 3個月、6個月、12個月(1年) 三欄，不要抽 7日 或 1個月：
{"timeDeposits":[{"bank":"恒生銀行","currency":"HKD","months":3,"rate":2.4,"minAmount":"HK$10,000","tag":"網上新資金"}]}
規則：
- currency 固定為 "HKD"，months 只能是 3、6 或 12，rate 為純數字（不含 %）。
- 同一銀行如有多行門檻，為每個年期（3/6/12個月）只保留最高利率那一筆，並填上對應 minAmount。
- 務必盡力抽出全部出現的銀行（恒生、中銀、南洋商業銀行、滙豐、渣打、富邦、工銀亞洲、東亞、星展、創興、招商永隆、上海商業、大眾、富融、Mox、PAObank、WeLab、ZA Bank、天星/EleBank），總計最多 45 筆。`;

    try {
      const r1 = await callGroqJSON(sysHKD, hkdParts.join("\n\n"), 4096);
      const rows1 = cleanDepositRows(r1.parsed?.timeDeposits, "HKD");
      collected.push(...rows1);
      if (r1.model) usedModels.push(r1.model);
      totalMs += r1.latencyMs;
      if (rows1.length > 0) hitLabels.push(`HKD(${rows1.length})`);
    } catch (e) {
      passErrors.push(`HKD:${e.message.slice(0, 40)}`);
    }
  }

  await sleep(2500);

  // ---- Pass 2: USD (Dedicated — StashAway 17 banks + MoneyHero USD) ----
  const usdParts = [];
  if (saUsd.ok) usdParts.push("=== StashAway 美元定期表 ===\n" + buildCompactSnippet(saUsd, generalRe, 3000, priorityRe));
  if (mhUsd.ok) usdParts.push("=== MoneyHero 美元定期表 ===\n" + buildCompactSnippet(mhUsd, generalRe, 1800, priorityRe));

  if (usdParts.length > 0) {
    const sysUSD = `你是香港銀行「美元 USD」定期存款表格提取器。只輸出合法 JSON，不要任何解釋。
表格通常按「銀行 | 7日 | 1月 | 3月 | 6月 | 1年 | 最低存款額」排列，請務必對準 3個月、6個月、12個月(1年) 三欄，略過 7日 與 1個月：
{"timeDeposits":[{"bank":"南洋商業銀行","currency":"USD","months":6,"rate":4.05,"minAmount":"US$13,000","tag":"新資金參考"}]}
規則：
- currency 固定為 "USD"，months 只能是 3、6 或 12，rate 為純數字（不含 %）。
- 同一銀行如有多個門檻，為每個年期（3/6/12個月）保留最高利率那一筆並寫明起存額。
- 務必把表格內全部出現的銀行抽出（富邦、大眾、工銀亞洲、南洋商業銀行、恒生、東亞、上海商業、星展、招商永隆、渣打、滙豐、中銀、創興、Mox、天星、富融、眾安），總計最多 45 筆。`;

    try {
      const r2 = await callGroqJSON(sysUSD, usdParts.join("\n\n"), 4096);
      const rows2 = cleanDepositRows(r2.parsed?.timeDeposits, "USD");
      collected.push(...rows2);
      if (r2.model) usedModels.push(r2.model);
      totalMs += r2.latencyMs;
      if (rows2.length > 0) hitLabels.push(`USD(${rows2.length})`);
    } catch (e) {
      passErrors.push(`USD:${e.message.slice(0, 40)}`);
    }
  }

  await sleep(2500);

  // ---- Pass 3: CNY (Dedicated — StashAway RMB + FlyAsia 26-bank RMB + MoneyHero CNY) ----
  const cnyParts = [];
  if (saCny.ok) cnyParts.push("=== StashAway 人民幣定期表 ===\n" + buildCompactSnippet(saCny, generalRe, 2400, priorityRe));
  if (faCny.ok) cnyParts.push("=== FlyAsia 人民幣定期表 ===\n" + buildCompactSnippet(faCny, generalRe, 1800, priorityRe));
  if (mhCny.ok) cnyParts.push("=== MoneyHero 人民幣定期表 ===\n" + buildCompactSnippet(mhCny, generalRe, 1200, priorityRe));

  if (cnyParts.length > 0) {
    const sysCNY = `你是香港銀行「人民幣 CNY」定期存款表格提取器。只輸出合法 JSON，不要任何解釋。
表格通常按「銀行 | 7日 | 1月 | 3月 | 6月 | 1年 | 最低存款額」排列，請務必對準 3個月、6個月、12個月(1年) 三欄，略過 7日 與 1個月兌換極短期：
{"timeDeposits":[{"bank":"南洋商業銀行","currency":"CNY","months":6,"rate":1.35,"minAmount":"RMB 100,000","tag":"最新參考"}]}
規則：
- currency 固定為 "CNY"，months 只能是 3、6 或 12，rate 為純數字（不含 %，人民幣一般約 0.3 至 3.5 之間）。
- 同一銀行每個年期保留最高利率那一筆並寫明起存額。
- 務必把表格內全部出現的銀行抽出（南洋商業銀行、富邦、工銀亞洲、東亞、恒生、中銀、滙豐、渣打、招商永隆、上海商業、星展、創興、大眾、富融、眾安、天星、Mox 等），總計最多 45 筆。`;

    try {
      const r3 = await callGroqJSON(sysCNY, cnyParts.join("\n\n"), 4096);
      const rows3 = cleanDepositRows(r3.parsed?.timeDeposits, "CNY");
      collected.push(...rows3);
      if (r3.model) usedModels.push(r3.model);
      totalMs += r3.latencyMs;
      if (rows3.length > 0) hitLabels.push(`CNY(${rows3.length})`);
    } catch (e) {
      passErrors.push(`CNY:${e.message.slice(0, 40)}`);
    }
  }

  // Fallback per currency only if a pass returned zero rows
  for (const cur of ["HKD", "USD", "CNY"]) {
    if (!collected.some((d) => d.currency === cur)) {
      collected.push(...existingDeposits.filter((d) => d.currency === cur));
    }
  }

  const finalRows = dedupeDeposits(collected).slice(0, 140);

  if (hitLabels.length > 0 && finalRows.length >= 10) {
    const uniqueBanks = new Set(finalRows.map((r) => r.bank)).size;
    sourceLogs.push({
      name: "香港定期利率爬蟲",
      status: "ok",
      detail: `${uniqueBanks} 間銀行 / ${finalRows.length} 筆 (${hitLabels.join("+")})`
    });
    return { data: finalRows, usedModel: usedModels[0] || null, latencyMs: totalMs, updated: true };
  }

  const errNote = passErrors.length ? passErrors.join("; ") : "來源表單未回傳有效筆數";
  sourceLogs.push({ name: "香港定期利率爬蟲", status: "warn", detail: `沿用舊值 (${errNote})` });
  return { data: existingDeposits, usedModel: usedModels[0] || null, latencyMs: totalMs, updated: false };
}

// ==================== 3. 香港找換店牌價 (直連 TTRate 全港找換店牌價榜) ====================
function parseTTRateTable(html, currencyCode, spotPerUnitHKD) {
  const tableRows = extractTablesToLines(html);
  const results = [];
  const seenShops = new Set();

  // TTRate row format: "小女孩 (上環) | - | - | 0.048510 | 0.048640 | 16:00"
  // or with bank TT + cash: "滙豐銀行 | 0.048300 | 0.048850 | 0.048100 | 0.049100 | 17:10"
  for (const row of tableRows) {
    const parts = row.split("|").map((s) => s.trim());
    if (parts.length < 3) continue;

    const rawName = parts[0];
    if (!rawName || rawName === "-" || /(商戶|找換店|銀行|買入|賣出|更新|電匯|現鈔|貨幣)/i.test(rawName)) {
      continue;
    }

    // Extract shop name & area from "小女孩 (上環)" or "2XCHANGE (尖沙咀)"
    let shop = rawName;
    let area = "香港";
    const m = rawName.match(/^(.+?)\s*[（(]([^）)]+)[）)]$/);
    if (m) {
      shop = m[1].trim();
      area = m[2].trim();
    }

    // Extract time stamp if present (e.g. "16:00")
    let updated = "";
    const lastCol = parts[parts.length - 1];
    if (/^\d{1,2}:\d{2}$/.test(lastCol)) {
      updated = lastCol;
    }

    // Collect valid positive decimal rates within reasonable range of spot rate
    const nums = [];
    for (let i = 1; i < parts.length; i++) {
      const cleanedNum = parts[i].replace(/,/g, "");
      if (/^\d+(\.\d+)?$/.test(cleanedNum)) {
        const val = parseFloat(cleanedNum);
        if (val > 0 && (!spotPerUnitHKD || (val >= spotPerUnitHKD * 0.82 && val <= spotPerUnitHKD * 1.18))) {
          nums.push(val);
        }
      }
    }

    if (nums.length === 0) continue;

    // On TTRate, columns are [TT Buy, TT Sell, Cash Buy, Cash Sell] -> cash rates are the rightmost pair!
    let buyHKD = 0;
    let sellHKD = 0;
    if (nums.length >= 2) {
      buyHKD = nums[nums.length - 2];
      sellHKD = nums[nums.length - 1];
      // Sanity check: sellHKD (customer buys foreign with HKD) should be >= buyHKD
      if (sellHKD < buyHKD * 0.985) {
        [buyHKD, sellHKD] = [sellHKD, buyHKD];
      }
    } else {
      // Only 1 rate listed (e.g. buy-only quote); skip unless clearly sell
      continue;
    }

    const dedupeKey = `${shop}|${area}`;
    if (seenShops.has(dedupeKey)) continue;
    seenShops.add(dedupeKey);

    results.push({
      shop,
      area,
      sellHKD,
      buyHKD,
      updated,
      url: `https://hk.ttrate.com/zh_hk/?c=${currencyCode}`
    });
  }

  // Sort cheapest sellHKD first (best rate for HKD -> Foreign)
  results.sort((a, b) => a.sellHKD - b.sellHKD);
  return results.slice(0, 16);
}

async function fetchRawHtmlSafe(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: HEADERS, signal: ctrl.signal, redirect: "follow" });
    if (!res.ok) return { ok: false, status: res.status, html: "" };
    const html = await res.text();
    return { ok: html.length > 500, status: res.status, html };
  } catch (_) {
    return { ok: false, status: 0, html: "" };
  } finally {
    clearTimeout(timer);
  }
}

async function updateMoneyChangers(existingChangers, spotRatesFromHKD, sourceLogs) {
  const targetCodes = ["JPY", "KRW", "TWD", "CNY", "THB", "USD", "GBP", "EUR"];
  const merged = spotRatesFromHKD
    ? calibrateChangersToSpot(existingChangers, spotRatesFromHKD)
    : structuredClone(existingChangers);

  let successCurrencies = 0;
  let totalShopsParsed = 0;

  // Fetch TTRate currency comparison pages in two small batches (4 + 4) so we don't burst requests
  for (const batch of [targetCodes.slice(0, 4), targetCodes.slice(4)]) {
    const batchRes = await Promise.all(
      batch.map(async (code) => {
        const url = `https://hk.ttrate.com/zh_hk/?c=${code}`;
        const raw = await fetchRawHtmlSafe(url);
        if (!raw.ok) return { code, rows: [] };
        const spot = spotRatesFromHKD?.[code] ? 1 / spotRatesFromHKD[code] : null;
        const rows = parseTTRateTable(raw.html, code, spot);
        return { code, rows };
      })
    );

    for (const item of batchRes) {
      if (item.rows.length >= 3) {
        merged[item.code] = item.rows;
        successCurrencies += 1;
        totalShopsParsed += item.rows.length;
      }
    }
    await sleep(800);
  }

  if (successCurrencies >= 3) {
    sourceLogs.push({
      name: "找換店牌價爬蟲",
      status: "ok",
      detail: `TTRate · 更新 ${successCurrencies} 幣種 / ${totalShopsParsed} 間找換店`
    });
    return { data: merged, usedModel: null, latencyMs: 0, updated: true };
  }

  // Secondary fallback: direct individual shop pages + Groq
  const shopsToFetch = [
    { shop: "發達鳥找換店", area: "深水埗", url: "https://www.richbirdhk.com/26368260322257720729.html" },
    { shop: "百年找換", area: "中環", url: "https://bcel1985.blogspot.com/" },
    { shop: "堅成找換", area: "尖沙咀重慶大廈", url: "https://www.ksme.hk/" }
  ];

  const results = await Promise.all(shopsToFetch.map(async (s) => ({ ...s, res: await fetchPageSafe(s.url) })));
  const okShops = results.filter((r) => r.res.ok);

  if (okShops.length === 0) {
    sourceLogs.push({
      name: "找換店牌價爬蟲",
      status: "warn",
      detail: spotRatesFromHKD ? "找換店網防爬，已按即時匯率校準參考價" : "沿用舊值"
    });
    return { data: merged, usedModel: null, latencyMs: 0, updated: Boolean(spotRatesFromHKD) };
  }

  const fxRegex = /(JPY|KRW|TWD|CNY|RMB|THB|USD|GBP|EUR|日圓|日元|韓元|台幣|人民幣|泰銖|美元|英鎊|歐元|\d+\.\d{2,5})/i;
  const snippet = okShops
    .map((s) => `=== ${s.shop} (${s.area}) ===\n${buildCompactSnippet(s.res, fxRegex, 1600)}`)
    .join("\n\n");

  const spotSummary = spotRatesFromHKD
    ? targetCodes.map((c) => `${c}≈${(1 / spotRatesFromHKD[c]).toFixed(5)}`).join(", ")
    : "無";

  const sys = `你是香港找換店匯率整理專家。只輸出合法 JSON，不要任何解釋文字。
提取 JPY, KRW, TWD, CNY, THB, USD, GBP, EUR 的「每 1 單位外幣等於多少港幣」賣出價 sellHKD 與買入價 buyHKD。
參考市場價：${spotSummary}
格式：{"moneyChangers":{"JPY":[{"shop":"發達鳥找換店","area":"深水埗","sellHKD":0.0489,"buyHKD":0.0479}]}}`;

  const { parsed, model, latencyMs } = await callGroqJSON(sys, snippet, 2500);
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
        const idx = existingList.findIndex((x) => x.shop === v.shop);
        const entry = {
          shop: v.shop,
          area: v.area || "香港",
          sellHKD: Number(v.sellHKD),
          buyHKD: Number(v.buyHKD),
          url: `https://hk.ttrate.com/zh_hk/?c=${cur}`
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
    { sell: 1.0012, buy: 0.996 },
    { sell: 1.0018, buy: 0.995 },
    { sell: 1.0025, buy: 0.994 },
    { sell: 1.0035, buy: 0.992 },
    { sell: 1.0055, buy: 0.990 }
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
