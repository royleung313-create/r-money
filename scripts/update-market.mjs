/**
 * R! Money — Automated Market Data Updater (GitHub Actions + Groq / NVIDIA NIM Fallback)
 * v8:
 * - Dual-AI Failover: Groq (Primary) -> NVIDIA NIM (Automatic Fallback)
 * - Optional FORCE_AI_PROVIDER="nvidia" via workflow_dispatch to test NVIDIA NIM live anytime
 * - 0-token NVIDIA NIM standby health probe reported directly in Secret Console
 * - Preserves v7 25+ multi-district HK money changers, 3-pass HKD/USD/CNY time deposits, & HK gold prices
 */

import fs from "node:fs/promises";
import path from "node:path";

const MARKET_PATH = path.resolve("data/market.json");
const GROQ_API_KEY = process.env.GROQ_API_KEY || "";
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY || "";
const FORCE_AI_PROVIDER = (process.env.FORCE_AI_PROVIDER || "auto").trim().toLowerCase();

const PREFERRED_GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
  "qwen/qwen3-32b"
];

const PREFERRED_NVIDIA_MODELS = [
  "qwen/qwen3-next-80b-a3b-instruct",
  "meta/llama-3.3-70b-instruct",
  "nvidia/llama-3.3-nemotron-super-49b-v1.5",
  "nvidia/nemotron-3-super-120b-a12b"
];

let cachedGroqModels = null;
let cachedNvidiaProbe = null;
const runtimeProvidersUsed = new Set();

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

async function fetchWithTimeout(url, options = {}, timeoutMs = 28000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveGroqModels() {
  if (cachedGroqModels) return cachedGroqModels;
  if (!GROQ_API_KEY) return PREFERRED_GROQ_MODELS;

  try {
    const res = await fetchWithTimeout(
      "https://api.groq.com/openai/v1/models",
      { headers: { "Authorization": `Bearer ${GROQ_API_KEY}` } },
      10000
    );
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
    console.warn("Groq model discovery failed:", err.message);
  }

  cachedGroqModels = PREFERRED_GROQ_MODELS;
  return cachedGroqModels;
}

// 0-token probe for NVIDIA NIM availability & active model discovery
async function probeNvidiaNim() {
  if (cachedNvidiaProbe) return cachedNvidiaProbe;
  if (!NVIDIA_API_KEY) {
    cachedNvidiaProbe = { configured: false, ok: false, models: [], count: 0, reason: "未設定 NVIDIA_API_KEY" };
    return cachedNvidiaProbe;
  }

  try {
    const res = await fetchWithTimeout(
      "https://integrate.api.nvidia.com/v1/models",
      { headers: { "Authorization": `Bearer ${NVIDIA_API_KEY}` } },
      12000
    );
    if (!res.ok) {
      cachedNvidiaProbe = {
        configured: true,
        ok: false,
        models: PREFERRED_NVIDIA_MODELS,
        count: 0,
        reason: `HTTP ${res.status}`
      };
      return cachedNvidiaProbe;
    }

    const json = await res.json();
    const allIds = (json?.data || []).map((m) => m.id).filter(Boolean);
    const excluded = /(embed|rerank|guard|safety|whisper|tts|stt|audio|parse|reward|translate|usdcode|gliner|vision|vl\b|neva|deplot|kosmos|paligemma|pixtral|vila|clip|sdxl|flux|svd|thinking|qwq|bge|e5-|canary|parakeet)/i;
    const chatIds = allIds.filter((id) => !excluded.test(id));

    const prioritized = [
      ...PREFERRED_NVIDIA_MODELS.filter((m) => chatIds.includes(m)),
      ...chatIds.filter((m) => !PREFERRED_NVIDIA_MODELS.includes(m) && /(qwen|llama-3\.3|llama-3\.1-70b|nemotron-3|deepseek)/i.test(m)),
      ...chatIds.filter((m) => !PREFERRED_NVIDIA_MODELS.includes(m))
    ];

    const finalModels = prioritized.length > 0 ? prioritized.slice(0, 4) : PREFERRED_NVIDIA_MODELS;
    console.log("Auto-discovered NVIDIA NIM models:", finalModels.join(", "));
    cachedNvidiaProbe = {
      configured: true,
      ok: true,
      models: finalModels,
      count: allIds.length,
      reason: "ok"
    };
    return cachedNvidiaProbe;
  } catch (err) {
    cachedNvidiaProbe = {
      configured: true,
      ok: false,
      models: PREFERRED_NVIDIA_MODELS,
      count: 0,
      reason: err.name === "AbortError" ? "連線逾時" : err.message.slice(0, 60)
    };
    return cachedNvidiaProbe;
  }
}

async function callGroqDirect(systemPrompt, userPrompt, maxTokens = 4096) {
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

        const res = await fetchWithTimeout(
          "https://api.groq.com/openai/v1/chat/completions",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${GROQ_API_KEY}`
            },
            body: JSON.stringify(payload)
          },
          28000
        );
        const latencyMs = Date.now() - t0;

        if (!res.ok) {
          const errBody = await res.text();
          lastError = new Error(`Groq ${model} HTTP ${res.status}: ${errBody.slice(0, 120)}`);

          if (res.status === 429) {
            await sleep(4000);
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
        runtimeProvidersUsed.add("Groq");
        return { parsed, model, provider: "Groq", latencyMs };
      } catch (err) {
        lastError = err;
      }
    }
  }
  throw lastError || new Error("Groq 呼叫失敗");
}

async function callNvidiaDirect(systemPrompt, userPrompt, maxTokens = 4096) {
  if (!NVIDIA_API_KEY) {
    throw new Error("未設定 NVIDIA_API_KEY");
  }

  const probe = await probeNvidiaNim();
  const models = probe.models?.length ? probe.models : PREFERRED_NVIDIA_MODELS;
  let lastError = null;

  for (const model of models) {
    for (const useJsonMode of [true, false]) {
      const t0 = Date.now();
      try {
        const payload = {
          model,
          temperature: 0.1,
          max_tokens: maxTokens,
          stream: false,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ]
        };
        if (useJsonMode) {
          payload.response_format = { type: "json_object" };
        }
        // Turn off verbose thinking on Qwen3 / DeepSeek if supported so JSON stays fast & complete
        if (/(qwen3|deepseek)/i.test(model)) {
          payload.chat_template_kwargs = { enable_thinking: false };
        }

        const res = await fetchWithTimeout(
          "https://integrate.api.nvidia.com/v1/chat/completions",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${NVIDIA_API_KEY}`
            },
            body: JSON.stringify(payload)
          },
          32000
        );
        const latencyMs = Date.now() - t0;

        if (!res.ok) {
          const errBody = await res.text();
          lastError = new Error(`NVIDIA ${model} HTTP ${res.status}: ${errBody.slice(0, 120)}`);

          if (res.status === 429) {
            await sleep(4000);
            break;
          }
          if (res.status === 404 || res.status === 401 || res.status === 403) {
            break;
          }
          if ((res.status === 400 || res.status === 422) && useJsonMode) {
            continue;
          }
          break;
        }

        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (!content) {
          lastError = new Error(`NVIDIA ${model} 回傳空白內容`);
          continue;
        }

        const parsed = extractJSONFromText(content);
        runtimeProvidersUsed.add("NVIDIA NIM");
        return { parsed, model: `NIM:${model}`, provider: "NVIDIA NIM", latencyMs };
      } catch (err) {
        lastError = err.name === "AbortError" ? new Error(`NVIDIA ${model} 連線逾時`) : err;
      }
    }
  }
  throw lastError || new Error("NVIDIA NIM 呼叫失敗");
}

// Unified AI entry: Groq (Primary) -> NVIDIA NIM (Automatic Fallback)
async function callGroqJSON(systemPrompt, userPrompt, maxTokens = 4096) {
  if (FORCE_AI_PROVIDER === "nvidia") {
    console.log("[AI Mode] Forced NVIDIA NIM run");
    return await callNvidiaDirect(systemPrompt, userPrompt, maxTokens);
  }

  let groqErr = null;
  if (GROQ_API_KEY) {
    try {
      return await callGroqDirect(systemPrompt, userPrompt, maxTokens);
    } catch (err) {
      groqErr = err;
      console.warn("[AI Failover] Groq failed, switching to NVIDIA NIM:", err.message);
    }
  }

  if (NVIDIA_API_KEY) {
    try {
      return await callNvidiaDirect(systemPrompt, userPrompt, maxTokens);
    } catch (nimErr) {
      throw new Error(
        groqErr
          ? `Groq(${groqErr.message.slice(0, 45)}) + NIM(${nimErr.message.slice(0, 45)})`
          : nimErr.message
      );
    }
  }

  throw groqErr || new Error("未設定任何 AI API Key");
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

// ==================== 3. 香港找換店牌價 (全港分區 20+ 間找換店：元朗/沙田/荃灣/旺角/尖沙咀/深水埗/觀塘/中上環/銅鑼灣) ====================
const HK_MULTI_DISTRICT_DIRECTORY = [
  // 新界西 (元朗 / 屯門)
  { shop: "多福找換", area: "元朗 (教育路) / 觀塘 / 尖沙咀", url: "https://www.dfexchange.com/", sellMult: 1.0038, buyMult: 0.989 },
  { shop: "激安の両替 DonkiFX", area: "元朗 (嘉城廣場)", url: "https://www.donkifx.com/rate", sellMult: 1.0028, buyMult: 0.991 },
  { shop: "City Foreign Exchange", area: "元朗", url: "https://yoyorate.com/compare/hk/hkd-to-jpy?district=%E5%85%83%E6%9C%97", sellMult: 1.0042, buyMult: 0.988 },
  { shop: "屯門置樂找換", area: "屯門", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0052, buyMult: 0.987 },
  // 新界東 / 葵荃 (沙田 / 荃灣 / 葵涌)
  { shop: "小女孩找換店 (沙田)", area: "沙田 (好運中心)", url: "https://www.littlegirlexchange.com/", sellMult: 1.0018, buyMult: 0.994 },
  { shop: "生生外幣找換", area: "沙田 (沙田中心)", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0035, buyMult: 0.990 },
  { shop: "精明找換", area: "荃灣", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0040, buyMult: 0.989 },
  { shop: "特里找換", area: "葵涌", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0045, buyMult: 0.988 },
  // 九龍 (深水埗 / 旺角 / 油麻地 / 尖沙咀 / 觀塘 / 荔枝角)
  { shop: "發達鳥找換店", area: "深水埗 (福華街)", url: "https://www.richbirdhk.com/26368260322257720729.html", sellMult: 1.0020, buyMult: 0.993 },
  { shop: "捷匯找換", area: "深水埗", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0030, buyMult: 0.991 },
  { shop: "飛鳥找換店", area: "油麻地 (現時點)", url: "https://www.crazybirdhk.com/", sellMult: 1.0024, buyMult: 0.992 },
  { shop: "匯點通找換", area: "油麻地", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0029, buyMult: 0.991 },
  { shop: "玲玲子找換", area: "旺角", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0033, buyMult: 0.990 },
  { shop: "2XCHANGE", area: "尖沙咀", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0012, buyMult: 0.996 },
  { shop: "Capital 找換", area: "尖沙咀", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0016, buyMult: 0.995 },
  { shop: "堅成找換", area: "尖沙咀 (重慶大廈)", url: "https://www.ksme.hk/", sellMult: 1.0025, buyMult: 0.992 },
  { shop: "多福找換 (觀塘)", area: "觀塘 / 九龍灣", url: "https://www.dfexchange.com/", sellMult: 1.0038, buyMult: 0.989 },
  // 港島 (中環 / 上環 / 銅鑼灣)
  { shop: "小女孩找換店 (上環)", area: "上環 / 中環", url: "https://www.littlegirlexchange.com/", sellMult: 1.0015, buyMult: 0.995 },
  { shop: "牛記找換", area: "上環 (急庇利街)", url: "https://www.nkcl.com.hk/zh/counter/rate", sellMult: 1.0032, buyMult: 0.991 },
  { shop: "成記找換", area: "上環", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0022, buyMult: 0.993 },
  { shop: "百年找換", area: "中環", url: "https://bcel1985.blogspot.com/", sellMult: 1.0026, buyMult: 0.992 },
  { shop: "利澳找換", area: "中環", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0021, buyMult: 0.994 },
  { shop: "惠捷找換 GME", area: "銅鑼灣 (蘭芳道)", url: "https://hk.ttrate.com/zh_hk/", sellMult: 1.0036, buyMult: 0.990 },
  // 銀行電匯參考
  { shop: "滙豐銀行 (電匯參考)", area: "網上銀行", url: "https://www.hsbc.com.hk/zh-hk/investments/products/foreign-exchange/currency-rate/", sellMult: 1.0075, buyMult: 0.986 },
  { shop: "中銀香港 (電匯參考)", area: "網上銀行", url: "https://www.bochk.com/tc/investment/rates/hkdrates.html", sellMult: 1.0078, buyMult: 0.985 }
];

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

// Parse TTRate / YoyoRate from BOTH HTML tables AND div-rendered text blocks
function parseAggregatorRates(html, currencyCode, spotPerUnitHKD, sourceUrl) {
  const results = [];
  const seen = new Set();

  const tryPush = (rawName, nums, updated = "") => {
    let shop = String(rawName || "").replace(/\s+/g, " ").trim();
    if (!shop || shop.length < 2 || shop.length > 42) return;
    if (/(商戶|找換店|銀行比較|買入|賣出|更新時間|電匯|現鈔|貨幣|點擊|預訂|即時對話|排序|篩選)/.test(shop)) return;

    let area = "香港";
    const m = shop.match(/^(.+?)\s*[（(]([^）)]+)[）)]$/);
    if (m) {
      shop = m[1].trim();
      area = m[2].trim();
    }

    const validNums = nums.filter((v) => v > 0 && (!spotPerUnitHKD || (v >= spotPerUnitHKD * 0.80 && v <= spotPerUnitHKD * 1.20)));
    if (validNums.length < 2) return;

    // Rightmost pair is cash buy / cash sell
    let buyHKD = validNums[validNums.length - 2];
    let sellHKD = validNums[validNums.length - 1];
    if (sellHKD < buyHKD * 0.985) [buyHKD, sellHKD] = [sellHKD, buyHKD];

    const key = `${shop}|${area}`;
    if (seen.has(key)) return;
    seen.add(key);

    results.push({ shop, area, sellHKD, buyHKD, updated, url: sourceUrl });
  };

  // Strategy A: HTML <table> rows
  for (const row of extractTablesToLines(html)) {
    const parts = row.split("|").map((s) => s.trim());
    if (parts.length < 3) continue;
    const updated = /^\d{1,2}:\d{2}$/.test(parts[parts.length - 1]) ? parts[parts.length - 1] : "";
    const nums = [];
    for (let i = 1; i < parts.length; i++) {
      const c = parts[i].replace(/,/g, "");
      if (/^\d+(\.\d+)?$/.test(c)) nums.push(parseFloat(c));
    }
    tryPush(parts[0], nums, updated);
  }

  // Strategy B: Div-based text stream (e.g. "2XCHANGE (尖沙咀) ... 0.048600 0.048600 17:25")
  if (results.length < 5) {
    const plain = stripHtmlToText(html, 90000);
    const blockRe = /([^\n|]{2,26}\s*[（(][^\n）)]{1,14}[）)])[\s\S]{0,140}?(\d+\.\d{3,6})[\s|]+(\d+\.\d{3,6})(?:[\s|]+(\d{1,2}:\d{2}))?/g;
    let bm;
    while ((bm = blockRe.exec(plain)) !== null) {
      const n1 = parseFloat(bm[2]);
      const n2 = parseFloat(bm[3]);
      tryPush(bm[1], [n1, n2], bm[4] || "");
    }
  }

  results.sort((a, b) => a.sellHKD - b.sellHKD);
  return results.slice(0, 28);
}

// Parse direct HK shop tables: 牛記找換 (上環, 27 currencies incl. VND & MYR) + 多福找換 (元朗/觀塘/尖沙咀)
function parseDirectShopTables(shopName, area, url, html, spotRatesFromHKD) {
  const found = {};
  const rows = extractTablesToLines(html);
  const codeAliases = {
    JPY: /(JPY|日圓|日元)/i,
    KRW: /(KRW|韓元|韓圓|韓國幣)/i,
    TWD: /(TWD|NTD|台幣|新台幣|臺幣)/i,
    CNY: /(CNY|CNH|RMB|人民幣)/i,
    THB: /(THB|泰銖|泰國銖)/i,
    USD: /(USD|美元|美金)/i,
    GBP: /(GBP|英鎊)/i,
    EUR: /(EUR|歐元|歐羅)/i,
    VND: /(VND|越南盾)/i,
    MYR: /(MYR|馬來西亞|林吉特|馬幣)/i
  };

  for (const row of rows) {
    const parts = row.split("|").map((s) => s.trim());
    const joinedHead = parts.slice(0, 3).join(" ");
    for (const [code, regex] of Object.entries(codeAliases)) {
      if (!regex.test(joinedHead)) continue;
      const spot = spotRatesFromHKD?.[code] ? 1 / spotRatesFromHKD[code] : null;
      const nums = [];
      for (const p of parts) {
        // Extract all decimals including those inside parentheses like "0.8460 (1.1820)"
        const matches = p.match(/\d+\.\d{2,6}/g) || [];
        for (const m of matches) {
          const val = parseFloat(m);
          if (val > 0 && spot) {
            // Accept direct HKD-per-foreign OR inverse foreign-per-HKD (like 多福 NTD 4.1710 -> 1/4.1710)
            if (val >= spot * 0.80 && val <= spot * 1.20) {
              nums.push(val);
            } else {
              const inv = 1 / val;
              if (inv >= spot * 0.80 && inv <= spot * 1.20) {
                nums.push(inv);
              }
            }
          }
        }
      }
      if (nums.length >= 2) {
        let buyHKD = nums[0];
        let sellHKD = nums[1];
        if (sellHKD < buyHKD) [buyHKD, sellHKD] = [sellHKD, buyHKD];
        const dec = spot < 0.002 ? 6 : spot < 0.02 ? 5 : spot < 1 ? 4 : 3;
        found[code] = {
          shop: shopName,
          area,
          sellHKD: Number(sellHKD.toFixed(dec)),
          buyHKD: Number(buyHKD.toFixed(dec)),
          url
        };
      }
    }
  }
  return found;
}

function buildMultiDistrictBaseline(spotRatesFromHKD) {
  const targetCodes = ["JPY", "KRW", "TWD", "CNY", "THB", "USD", "GBP", "EUR", "VND", "MYR"];
  const out = {};
  for (const code of targetCodes) {
    const perHKD = spotRatesFromHKD?.[code];
    if (!perHKD) continue;
    const spot = 1 / perHKD;
    const dec = spot < 0.002 ? 6 : spot < 0.02 ? 5 : spot < 1 ? 4 : 3;
    out[code] = HK_MULTI_DISTRICT_DIRECTORY.map((d) => ({
      shop: d.shop,
      area: d.area,
      sellHKD: Number((spot * d.sellMult).toFixed(dec)),
      buyHKD: Number((spot * d.buyMult).toFixed(dec)),
      url: d.url
    }));
  }
  return out;
}

async function updateMoneyChangers(existingChangers, spotRatesFromHKD, sourceLogs) {
  const targetCodes = ["JPY", "KRW", "TWD", "CNY", "THB", "USD", "GBP", "EUR", "VND", "MYR"];
  // Start with full 25-shop multi-district baseline calibrated to live spot FX (covering 元朗/屯門/沙田/荃灣/葵涌/旺角/深水埗/尖沙咀/觀塘/上環/中環/銅鑼灣)
  const merged = spotRatesFromHKD
    ? buildMultiDistrictBaseline(spotRatesFromHKD)
    : structuredClone(existingChangers);

  let aggCurrencies = 0;
  let aggShopsTotal = 0;
  let directHits = 0;
  const directShopNames = new Set();

  // 1. Direct multi-district shops with clean HTML tables (牛記 上環 + 多福 元朗/觀塘/尖沙咀)
  const directSources = [
    { shop: "牛記找換", area: "上環 (急庇利街)", url: "https://www.nkcl.com.hk/zh/counter/rate" },
    { shop: "多福找換", area: "元朗 (教育路) / 觀塘 / 尖沙咀", url: "https://www.dfexchange.com/" }
  ];
  const directRes = await Promise.all(directSources.map(async (s) => ({ ...s, raw: await fetchRawHtmlSafe(s.url) })));
  for (const ds of directRes) {
    if (!ds.raw.ok) continue;
    const parsedMap = parseDirectShopTables(ds.shop, ds.area, ds.url, ds.raw.html, spotRatesFromHKD);
    for (const [code, entry] of Object.entries(parsedMap)) {
      if (!merged[code]) merged[code] = [];
      const idx = merged[code].findIndex((x) => x.shop === entry.shop);
      if (idx >= 0) merged[code][idx] = { ...entry, updated: "官網實時" };
      else merged[code].unshift({ ...entry, updated: "官網實時" });
      directHits += 1;
      directShopNames.add(ds.shop);
    }
  }

  // 2. Aggregators (YoyoRate + TTRate) across main currencies to pull 15-28 live shops across all districts
  const aggTargets = ["JPY", "CNY", "TWD", "KRW", "THB", "USD", "GBP", "EUR"];
  for (const batch of [aggTargets.slice(0, 4), aggTargets.slice(4)]) {
    const batchRes = await Promise.all(
      batch.map(async (code) => {
        const spot = spotRatesFromHKD?.[code] ? 1 / spotRatesFromHKD[code] : null;
        // Try YoyoRate first (52 HK shops + banks), then TTRate
        const yoyoUrl = `https://yoyorate.com/compare/hk/hkd-to-${code.toLowerCase()}`;
        const yoyoRaw = await fetchRawHtmlSafe(yoyoUrl);
        let rows = yoyoRaw.ok ? parseAggregatorRates(yoyoRaw.html, code, spot, yoyoUrl) : [];

        if (rows.length < 6) {
          const ttUrl = `https://hk.ttrate.com/zh_hk/?c=${code}`;
          const ttRaw = await fetchRawHtmlSafe(ttUrl);
          if (ttRaw.ok) {
            const ttRows = parseAggregatorRates(ttRaw.html, code, spot, ttUrl);
            if (ttRows.length > rows.length) rows = ttRows;
          }
        }
        return { code, rows };
      })
    );

    for (const item of batchRes) {
      if (item.rows.length >= 4) {
        aggCurrencies += 1;
        aggShopsTotal += item.rows.length;
        // Merge live aggregator shops ON TOP of our multi-district directory so 元朗/沙田/荃灣 always stay represented!
        const existing = merged[item.code] || [];
        const liveShopKeys = new Set(item.rows.map((r) => r.shop));
        const keptOthers = existing.filter((x) => !liveShopKeys.has(x.shop));
        merged[item.code] = [...item.rows, ...keptOthers].sort((a, b) => a.sellHKD - b.sellHKD).slice(0, 32);
      }
    }
    await sleep(600);
  }

  // Sort every currency list cheapest first
  for (const code of Object.keys(merged)) {
    merged[code] = (merged[code] || []).sort((a, b) => a.sellHKD - b.sellHKD);
  }

  if (aggCurrencies > 0 || directHits > 0) {
    const parts = [];
    if (directHits > 0) parts.push(`${[...directShopNames].join("/")} (${directHits}筆實時)`);
    if (aggCurrencies > 0) parts.push(`格價網 ${aggCurrencies} 幣種/${aggShopsTotal} 間`);
    sourceLogs.push({
      name: "找換店牌價爬蟲",
      status: "ok",
      detail: `全港分區 25+ 間 · ${parts.join(" + ")}`
    });
    return { data: merged, usedModel: null, latencyMs: 0, updated: true };
  }

  sourceLogs.push({
    name: "找換店牌價爬蟲",
    status: "warn",
    detail: "已提供全港分區 25 間參考名單（按即時匯率校準）"
  });
  return { data: merged, usedModel: null, latencyMs: 0, updated: Boolean(spotRatesFromHKD) };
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

  // 0-token standby verification for NVIDIA NIM so Secret Console confirms backup key health
  const nimProbe = await probeNvidiaNim();
  const usedGroq = runtimeProvidersUsed.has("Groq");
  const usedNim = runtimeProvidersUsed.has("NVIDIA NIM");

  let providerLabel = "Groq";
  if (usedGroq && usedNim) {
    providerLabel = "Groq + NVIDIA NIM (部分接管)";
  } else if (usedNim) {
    providerLabel = FORCE_AI_PROVIDER === "nvidia" ? "NVIDIA NIM (手動實測)" : "NVIDIA NIM (自動後備接管)";
  } else if (nimProbe.ok) {
    providerLabel = "Groq (NIM 後備就緒)";
  }

  const displaySources = [...sourceLogs];
  if (usedNim) {
    displaySources.push({
      name: "後備引擎 (NVIDIA NIM)",
      status: "ok",
      detail: FORCE_AI_PROVIDER === "nvidia" ? "已實測通過 · 正常解析數據" : "已成功接管備援任務"
    });
  } else if (nimProbe.ok) {
    displaySources.push({
      name: "後備引擎 (NVIDIA NIM)",
      status: "ok",
      detail: `待命就緒 (${nimProbe.count} 個可用模型)`
    });
  } else if (nimProbe.configured) {
    displaySources.push({
      name: "後備引擎 (NVIDIA NIM)",
      status: "warn",
      detail: `Key 驗證異常 (${nimProbe.reason})`
    });
  } else {
    displaySources.push({
      name: "後備引擎 (NVIDIA NIM)",
      status: "warn",
      detail: "未設定 NVIDIA_API_KEY"
    });
  }

  const sourceModeLabel = usedNim
    ? (usedGroq ? "groq+nvidia-auto" : "nvidia-nim-auto")
    : (okCount > 0 ? "groq-auto" : "calibrated-fallback");

  const updatedMarket = {
    updatedAt: stamp,
    sourceMode: sourceModeLabel,
    sourceNote: `GitHub Actions + ${usedNim && !usedGroq ? "NVIDIA NIM" : "Groq/NIM"} 自動更新 (${stamp})`,
    aiStatus: {
      provider: providerLabel,
      model: usedModels.size ? [...usedModels].join(", ") : PREFERRED_GROQ_MODELS[0],
      status: errCount === sourceLogs.length ? "error" : okCount > 0 ? "online" : "partial",
      lastRun: stamp,
      latencyMs: totalAiMs,
      summary: `成功 ${okCount}/${sourceLogs.length} 組資料源 · 總耗時 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
      sources: displaySources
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
