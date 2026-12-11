/* R! Money — v2 Frontend Application
 * Features:
 * 1. Dual-currency Home + Multi-currency Board with click-to-transfer amount & + - x / Calculator Keypad
 * 2. One-tap GPS location -> auto local weather & auto local currency
 * 3. Dark default + Pure White theme toggle
 * 4. Triple-tap R! Logo -> Secret Diagnostic Console (Connection Ping, Groq AI status, Data counts)
 * 5. Crisp inline SVG flags (works cleanly on Windows & iOS)
 */

const STORAGE_KEYS = {
  theme: "rmoney_theme",
  currency: "rmoney_last_currency",
  city: "rmoney_last_city",
  fxCache: "rmoney_fx_rates_cache",
  customCurrencies: "rmoney_custom_currencies",
  hiddenCurrencies: "rmoney_hidden_currencies"
};

const FALLBACK_RATES_FROM_HKD = {
  HKD: 1,
  JPY: 20.5,
  KRW: 169.0,
  TWD: 4.22,
  THB: 4.33,
  CNY: 0.855,
  USD: 0.128,
  GBP: 0.098,
  EUR: 0.117,
  AUD: 0.198,
  SGD: 0.171,
  CAD: 0.181,
  VND: 3260,
  MYR: 0.57,
  MOP: 1.03,
  PHP: 7.45,
  IDR: 2040,
  NZD: 0.218,
  CHF: 0.113,
  INR: 10.85,
  AED: 0.472,
  TRY: 4.45
};

const HKD_META = { code: "HKD", name: "港幣", symbol: "HK$", unit: 1 };

const CORE_BOARD_CODES = ["HKD", "JPY", "THB", "CNY", "KRW", "TWD", "USD"];

// Crisp inline SVG Flags so Windows Chrome & iOS Safari both look sharp
const FLAG_SVGS = {
  HKD: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#de2910"/><g transform="translate(15,11)" fill="#fff"><circle r="1.4"/><ellipse rx="1.6" ry="3.6" transform="rotate(0) translate(0,-4.4)"/><ellipse rx="1.6" ry="3.6" transform="rotate(72) translate(0,-4.4)"/><ellipse rx="1.6" ry="3.6" transform="rotate(144) translate(0,-4.4)"/><ellipse rx="1.6" ry="3.6" transform="rotate(216) translate(0,-4.4)"/><ellipse rx="1.6" ry="3.6" transform="rotate(288) translate(0,-4.4)"/></g></svg>`,
  JPY: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#ffffff"/><circle cx="15" cy="11" r="5.6" fill="#bc002d"/></svg>`,
  THB: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#a51931"/><rect y="3.7" width="30" height="14.6" fill="#fff"/><rect y="7.3" width="30" height="7.4" fill="#2d2a4a"/></svg>`,
  CNY: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#de2910"/><polygon points="6,3.2 7.1,6.5 10.5,6.5 7.7,8.5 8.8,11.8 6,9.8 3.2,11.8 4.3,8.5 1.5,6.5 4.9,6.5" fill="#ffde00"/><circle cx="12.2" cy="3.5" r="0.9" fill="#ffde00"/><circle cx="14" cy="5.8" r="0.9" fill="#ffde00"/><circle cx="14" cy="8.7" r="0.9" fill="#ffde00"/><circle cx="12.2" cy="10.9" r="0.9" fill="#ffde00"/></svg>`,
  KRW: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#ffffff"/><circle cx="15" cy="11" r="5" fill="#cd2e3a"/><path d="M10 11 A5 5 0 0 0 20 11 A2.5 2.5 0 0 0 15 11 A2.5 2.5 0 0 1 10 11 Z" fill="#0047a0"/><g stroke="#111" stroke-width="1.2"><line x1="5" y1="5" x2="8.5" y2="2.5"/><line x1="6" y1="6.5" x2="9.5" y2="4"/><line x1="21.5" y1="2.5" x2="25" y2="5"/><line x1="20.5" y1="4" x2="24" y2="6.5"/><line x1="5" y1="17" x2="8.5" y2="19.5"/><line x1="21.5" y1="19.5" x2="25" y2="17"/></g></svg>`,
  TWD: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#fe0000"/><rect width="15" height="11" fill="#000095"/><circle cx="7.5" cy="5.5" r="3" fill="#ffffff"/></svg>`,
  USD: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#fff"/><g fill="#b22234"><rect y="0" width="30" height="1.7"/><rect y="3.4" width="30" height="1.7"/><rect y="6.8" width="30" height="1.7"/><rect y="10.2" width="30" height="1.7"/><rect y="13.6" width="30" height="1.7"/><rect y="17" width="30" height="1.7"/><rect y="20.3" width="30" height="1.7"/></g><rect width="13.5" height="11.9" fill="#3c3b6e"/><g fill="#fff"><circle cx="3" cy="3" r="0.8"/><circle cx="6.8" cy="3" r="0.8"/><circle cx="10.5" cy="3" r="0.8"/><circle cx="4.8" cy="6" r="0.8"/><circle cx="8.6" cy="6" r="0.8"/><circle cx="3" cy="9" r="0.8"/><circle cx="6.8" cy="9" r="0.8"/><circle cx="10.5" cy="9" r="0.8"/></g></svg>`,
  GBP: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#012169"/><path d="M0 0 L30 22 M30 0 L0 22" stroke="#fff" stroke-width="4"/><path d="M0 0 L30 22 M30 0 L0 22" stroke="#c8102e" stroke-width="2"/><path d="M15 0 V22 M0 11 H30" stroke="#fff" stroke-width="6"/><path d="M15 0 V22 M0 11 H30" stroke="#c8102e" stroke-width="3.2"/></svg>`,
  EUR: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#003399"/><g fill="#ffcc00" transform="translate(15,11)"><circle cy="-6.5" r="0.9"/><circle cx="3.3" cy="-5.6" r="0.9"/><circle cx="5.6" cy="-3.3" r="0.9"/><circle cx="6.5" r="0.9"/><circle cx="5.6" cy="3.3" r="0.9"/><circle cx="3.3" cy="5.6" r="0.9"/><circle cy="6.5" r="0.9"/><circle cx="-3.3" cy="5.6" r="0.9"/><circle cx="-5.6" cy="3.3" r="0.9"/><circle cx="-6.5" r="0.9"/><circle cx="-5.6" cy="-3.3" r="0.9"/><circle cx="-3.3" cy="-5.6" r="0.9"/></g></svg>`,
  AUD: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#00008b"/><rect width="13" height="10" fill="#012169"/><path d="M0 0 L13 10 M13 0 L0 10" stroke="#fff" stroke-width="2"/><path d="M6.5 0 V10 M0 5 H13" stroke="#fff" stroke-width="3"/><path d="M6.5 0 V10 M0 5 H13" stroke="#c8102e" stroke-width="1.6"/><g fill="#fff"><circle cx="22" cy="6" r="1.1"/><circle cx="25" cy="11" r="1"/><circle cx="21" cy="15" r="1.2"/><circle cx="18" cy="11" r="0.9"/><circle cx="7" cy="16" r="1.5"/></g></svg>`,
  SGD: `<svg viewBox="0 0 30 22"><rect width="30" height="11" fill="#ef3340"/><rect y="11" width="30" height="11" fill="#ffffff"/><circle cx="7.5" cy="5.5" r="3.4" fill="#fff"/><circle cx="8.8" cy="5.5" r="3.1" fill="#ef3340"/><g fill="#fff"><circle cx="11.5" cy="4.2" r="0.7"/><circle cx="13.2" cy="5.4" r="0.7"/><circle cx="12.5" cy="7.2" r="0.7"/><circle cx="10.5" cy="7.2" r="0.7"/><circle cx="9.9" cy="5.4" r="0.7"/></g></svg>`,
  CAD: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#ff0000"/><rect x="7.5" width="15" height="22" fill="#ffffff"/><polygon points="15,4.5 16.5,8.5 19.5,7.8 18,11 20,12.5 16.2,13.2 15.8,17.2 14.2,17.2 13.8,13.2 10,12.5 12,11 10.5,7.8 13.5,8.5" fill="#ff0000"/></svg>`,
  VND: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#da251d"/><polygon points="15,4.8 16.6,9.6 21.6,9.6 17.5,12.5 19.1,17.3 15,14.3 10.9,17.3 12.5,12.5 8.4,9.6 13.4,9.6" fill="#ffff00"/></svg>`,
  MYR: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#fff"/><g fill="#cc0001"><rect y="0" width="30" height="1.6"/><rect y="3.2" width="30" height="1.6"/><rect y="6.4" width="30" height="1.6"/><rect y="9.6" width="30" height="1.6"/><rect y="12.8" width="30" height="1.6"/><rect y="16" width="30" height="1.6"/><rect y="19.2" width="30" height="1.6"/></g><rect width="15" height="11.2" fill="#010066"/><circle cx="6.2" cy="5.6" r="3.2" fill="#ffcc00"/><circle cx="7.3" cy="5.6" r="2.7" fill="#010066"/><polygon points="10.8,3.2 11.4,4.8 13,4.8 11.7,5.8 12.2,7.3 10.8,6.4 9.4,7.3 9.9,5.8 8.6,4.8 10.2,4.8" fill="#ffcc00"/></svg>`,
  MOP: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#00785e"/><g fill="#fff" transform="translate(15,12)"><ellipse rx="2" ry="4.5"/><ellipse rx="2" ry="4" transform="rotate(-35)"/><ellipse rx="2" ry="4" transform="rotate(35)"/><rect x="-6" y="4.5" width="12" height="1.1"/></g><polygon points="15,2.5 15.6,4.2 17.3,4.2 15.9,5.2 16.4,6.8 15,5.8 13.6,6.8 14.1,5.2 12.7,4.2 14.4,4.2" fill="#ffde00"/></svg>`,
  PHP: `<svg viewBox="0 0 30 22"><rect width="30" height="11" fill="#0038a8"/><rect y="11" width="30" height="11" fill="#ce1126"/><polygon points="0,0 13,11 0,22" fill="#ffffff"/><circle cx="4.8" cy="11" r="2.3" fill="#fcd116"/></svg>`,
  IDR: `<svg viewBox="0 0 30 22"><rect width="30" height="11" fill="#ce1126"/><rect y="11" width="30" height="11" fill="#ffffff"/></svg>`,
  NZD: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#00247d"/><rect width="13" height="10" fill="#012169"/><path d="M0 0 L13 10 M13 0 L0 10" stroke="#fff" stroke-width="2"/><path d="M6.5 0 V10 M0 5 H13" stroke="#fff" stroke-width="3"/><path d="M6.5 0 V10 M0 5 H13" stroke="#cc142b" stroke-width="1.6"/><g fill="#cc142b" stroke="#fff" stroke-width="0.6"><circle cx="22" cy="5" r="1.2"/><circle cx="25" cy="10" r="1.1"/><circle cx="22" cy="16" r="1.3"/><circle cx="18.5" cy="10" r="1.1"/></g></svg>`,
  CHF: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#d52b1e"/><rect x="13" y="4.5" width="4" height="13" fill="#ffffff"/><rect x="8.5" y="9" width="13" height="4" fill="#ffffff"/></svg>`,
  INR: `<svg viewBox="0 0 30 22"><rect width="30" height="7.3" fill="#ff9933"/><rect y="7.3" width="30" height="7.4" fill="#ffffff"/><rect y="14.7" width="30" height="7.3" fill="#138808"/><circle cx="15" cy="11" r="2.6" fill="none" stroke="#000080" stroke-width="1.1"/></svg>`,
  AED: `<svg viewBox="0 0 30 22"><rect width="30" height="7.3" fill="#00732f"/><rect y="7.3" width="30" height="7.4" fill="#ffffff"/><rect y="14.7" width="30" height="7.3" fill="#000000"/><rect width="7.5" height="22" fill="#ff0000"/></svg>`,
  TRY: `<svg viewBox="0 0 30 22"><rect width="30" height="22" fill="#e30a17"/><circle cx="12.5" cy="11" r="5" fill="#ffffff"/><circle cx="13.8" cy="11" r="4" fill="#e30a17"/><polygon points="17.5,11 20.5,12 19.3,9.5 19.3,12.5 20.5,10" fill="#ffffff"/></svg>`
};

const EXTRA_CURRENCY_CATALOG = [
  {
    code: "VND", name: "越南盾", symbol: "₫", countryCodes: ["VN"], unit: 10000, defaultAmount: 500000,
    cities: [
      { name: "胡志明市", lat: 10.8231, lon: 106.6297 },
      { name: "河內", lat: 21.0278, lon: 105.8342 },
      { name: "峴港", lat: 16.0544, lon: 108.2022 }
    ],
    taxPresets: [
      { label: "-8% 退稅參考", factor: 0.92, note: "越南旅客退稅參考" },
      { label: "+10% 含稅", factor: 1.1, note: "餐廳/酒店加稅" }
    ]
  },
  {
    code: "MYR", name: "馬來西亞林吉特", symbol: "RM", countryCodes: ["MY"], unit: 100, defaultAmount: 200,
    cities: [
      { name: "吉隆坡", lat: 3.1390, lon: 101.6869 },
      { name: "檳城", lat: 5.4141, lon: 100.3288 }
    ],
    taxPresets: [
      { label: "+16% 稅及服務費", factor: 1.16, note: "10% 服務費 + 6% SST" }
    ]
  },
  {
    code: "MOP", name: "澳門幣", symbol: "MOP$", countryCodes: ["MO"], unit: 100, defaultAmount: 500,
    cities: [{ name: "澳門", lat: 22.1987, lon: 113.5439 }],
    taxPresets: [{ label: "+10% 服務費", factor: 1.1, note: "澳門餐廳加一" }]
  },
  {
    code: "PHP", name: "菲律賓披索", symbol: "₱", countryCodes: ["PH"], unit: 100, defaultAmount: 2000,
    cities: [
      { name: "馬尼拉", lat: 14.5995, lon: 120.9842 },
      { name: "宿霧", lat: 10.3157, lon: 123.8854 }
    ],
    taxPresets: [{ label: "+12% VAT", factor: 1.12, note: "菲律賓增值稅" }]
  },
  {
    code: "IDR", name: "印尼盾", symbol: "Rp", countryCodes: ["ID"], unit: 10000, defaultAmount: 500000,
    cities: [
      { name: "峇里島", lat: -8.4095, lon: 115.1889 },
      { name: "雅加達", lat: -6.2088, lon: 106.8456 }
    ],
    taxPresets: [{ label: "+15% 稅及加一", factor: 1.15, note: "峇里島餐廳稅費參考" }]
  },
  {
    code: "NZD", name: "紐西蘭元", symbol: "NZ$", countryCodes: ["NZ"], unit: 1, defaultAmount: 100,
    cities: [
      { name: "奧克蘭", lat: -36.8485, lon: 174.7633 },
      { name: "皇后鎮", lat: -45.0312, lon: 168.6626 }
    ],
    taxPresets: [{ label: "-13% 退稅參考", factor: 0.87, note: "15% GST 退稅參考" }]
  },
  {
    code: "CHF", name: "瑞士法郎", symbol: "CHF", countryCodes: ["CH"], unit: 1, defaultAmount: 100,
    cities: [
      { name: "蘇黎世", lat: 47.3769, lon: 8.5417 },
      { name: "日內瓦", lat: 46.2044, lon: 6.1432 }
    ],
    taxPresets: [{ label: "-6% 退稅參考", factor: 0.94, note: "瑞士 8.1% VAT 退稅參考" }]
  },
  {
    code: "INR", name: "印度盧比", symbol: "₹", countryCodes: ["IN"], unit: 100, defaultAmount: 2000,
    cities: [{ name: "新德里", lat: 28.6139, lon: 77.2090 }],
    taxPresets: []
  },
  {
    code: "AED", name: "阿聯酋迪拉姆", symbol: "AED", countryCodes: ["AE"], unit: 1, defaultAmount: 200,
    cities: [{ name: "杜拜", lat: 25.2048, lon: 55.2708 }],
    taxPresets: [{ label: "-4% 退稅參考", factor: 0.96, note: "杜拜 5% VAT 退稅參考" }]
  },
  {
    code: "TRY", name: "土耳其里拉", symbol: "₺", countryCodes: ["TR"], unit: 100, defaultAmount: 1000,
    cities: [{ name: "伊斯坦堡", lat: 41.0082, lon: 28.9784 }],
    taxPresets: [{ label: "-10% 退稅參考", factor: 0.9, note: "土耳其旅客退稅參考" }]
  }
];

const COUNTRY_TO_FLAG_CODE = {
  TW: "TWD", KR: "KRW", JP: "JPY", AU: "AUD", GB: "GBP", US: "USD", HK: "HKD", VN: "VND", MY: "MYR", MO: "MOP", PH: "PHP", ID: "IDR", NZ: "NZD", CH: "CHF", IN: "INR", AE: "AED", TR: "TRY"
};

function flagHTML(code, small = false) {
  const c = COUNTRY_TO_FLAG_CODE[code] || code;
  const svg = FLAG_SVGS[c];
  if (svg) {
    return `<span class="${small ? "flag-svg-sm" : "flag-svg"}">${svg}</span>`;
  }
  return `<span class="flag-iso-badge${small ? " sm" : ""}">${c}</span>`;
}

const state = {
  rules: null,
  market: null,
  ratesFromHKD: { ...FALLBACK_RATES_FROM_HKD },
  fxUpdatedAt: "離線預設",
  currentTab: "tab-fx",

  // Tab 1 Dual-Currency State
  selectedCurrency: localStorage.getItem(STORAGE_KEYS.currency) || "JPY",
  selectedCity: localStorage.getItem(STORAGE_KEYS.city) || "",
  dualActiveCode: null, // either selectedCurrency or "HKD"
  dualExpr: "10000",
  dualHkdFirst: false,
  activeTaxFactor: 1,
  activeTaxLabel: "原價基準",

  // Tab 2 Multi-Currency Board State
  baseCurrencies: [],
  boardActiveCode: "JPY",
  boardExpr: "100",
  boardShowAll: false,
  boardEditMode: false,

  // Keypad state
  keypadCollapsed: true,

  // GPS state
  gpsActive: false,
  gpsCityName: "",
  gpsCountryCode: "",
  gpsCurrencyCode: "",
  gpsLat: null,
  gpsLon: null,

  // Tab 4 & 5
  selectedGoldIndex: 0,
  openMilesBankId: null, // All collapsed by default!
  milesBankState: {},
  tripMultiplier: 1,

  // Secret triple tap tracker
  logoTapCount: 0,
  logoTapTimer: null
};

const $ = (id) => document.getElementById(id);

// ==================== SAFE ARITHMETIC PARSER (+ - * /) ====================
function evaluateExpression(rawExpr) {
  if (!rawExpr) return 0;
  // Clean spaces & trailing operators
  let expr = String(rawExpr).replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/\s+/g, "");
  while (expr.length && /[+\-*/.]$/.test(expr)) {
    expr = expr.slice(0, -1);
  }
  if (!expr) return 0;
  // Tokenize numbers and operators
  const tokens = [];
  let numBuf = "";
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if ((ch >= "0" && ch <= "9") || ch === ".") {
      numBuf += ch;
    } else if (["+", "-", "*", "/"].includes(ch)) {
      if (numBuf !== "") {
        tokens.push(parseFloat(numBuf));
        numBuf = "";
      } else if (ch === "-" && tokens.length === 0) {
        numBuf = "-";
        continue;
      }
      tokens.push(ch);
    }
  }
  if (numBuf !== "" && numBuf !== "-") {
    tokens.push(parseFloat(numBuf));
  }
  if (tokens.length === 0 || typeof tokens[0] !== "number" || isNaN(tokens[0])) return 0;

  // Pass 1: * and /
  const pass1 = [tokens[0]];
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i];
    const next = tokens[i + 1];
    if (typeof next !== "number" || isNaN(next)) break;
    if (op === "*") {
      pass1[pass1.length - 1] = pass1[pass1.length - 1] * next;
    } else if (op === "/") {
      pass1[pass1.length - 1] = next === 0 ? 0 : pass1[pass1.length - 1] / next;
    } else {
      pass1.push(op, next);
    }
  }

  // Pass 2: + and -
  let result = pass1[0];
  for (let i = 1; i < pass1.length; i += 2) {
    const op = pass1[i];
    const next = pass1[i + 1];
    if (typeof next !== "number" || isNaN(next)) break;
    if (op === "+") result += next;
    else if (op === "-") result -= next;
  }
  return isFinite(result) ? Math.max(0, result) : 0;
}

function prettyExpr(expr) {
  return String(expr || "0")
    .replace(/\*/g, " × ")
    .replace(/\//g, " ÷ ")
    .replace(/\+/g, " + ")
    .replace(/-/g, " − ");
}

function hasOperator(expr) {
  return /[+\-*/]/.test(String(expr || ""));
}

function formatMoneyDisplay(val, code) {
  if (!isFinite(val)) return "0";
  const decimals = ["JPY", "KRW", "VND", "IDR"].includes(code) ? (val < 10 ? 2 : 0) : 2;
  return val.toLocaleString("en-US", {
    minimumFractionDigits: decimals === 0 ? 0 : 2,
    maximumFractionDigits: decimals
  });
}

function formatTransferNumber(val) {
  if (!isFinite(val) || val <= 0) return "0";
  const rounded = Math.round(val * 100) / 100;
  return String(rounded);
}

// ==================== THEME (Dark Default + Pure White) ====================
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
  $("themeLabel").textContent = theme === "dark" ? "純白" : "深色";
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = theme === "dark" ? "#0b0f19" : "#ffffff";
}

// ==================== TABS & KEYPAD DOCK VISIBILITY ====================
function initTabs() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
}

function switchTab(tabId) {
  state.currentTab = tabId;
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
  const panel = $(tabId);
  const btn = document.querySelector(`.nav-item[data-tab="${tabId}"]`);
  if (panel) panel.classList.add("active");
  if (btn) btn.classList.add("active");
  updateKeypadVisibility();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateKeypadVisibility() {
  const dock = $("calcDock");
  const usesKeypad = state.currentTab === "tab-fx" || state.currentTab === "tab-exchange";
  if (!usesKeypad) {
    dock.classList.add("hidden");
    document.body.classList.remove("keypad-open", "keypad-collapsed");
    return;
  }
  dock.classList.remove("hidden");
  dock.classList.toggle("collapsed", state.keypadCollapsed);
  const iconEl = $("calcToggleIcon");
  const textEl = $("calcToggleText");
  const arrowEl = $("calcToggleArrow");
  if (state.keypadCollapsed) {
    if (iconEl) iconEl.style.display = "inline";
    if (textEl) textEl.textContent = "計數機";
    if (arrowEl) arrowEl.textContent = "▲";
  } else {
    if (iconEl) iconEl.style.display = "none";
    if (textEl) textEl.textContent = "收起";
    if (arrowEl) arrowEl.textContent = "▼";
  }
  document.body.classList.toggle("keypad-open", !state.keypadCollapsed);
  document.body.classList.toggle("keypad-collapsed", state.keypadCollapsed);
  syncKeypadHeader();
}

function syncKeypadHeader() {
  if (state.currentTab === "tab-fx") {
    $("calcTargetBadge").textContent = state.dualActiveCode || state.selectedCurrency;
    $("calcExprDisplay").textContent = prettyExpr(state.dualExpr);
  } else if (state.currentTab === "tab-exchange") {
    $("calcTargetBadge").textContent = state.boardActiveCode;
    $("calcExprDisplay").textContent = prettyExpr(state.boardExpr);
  }
}

// ==================== ANTI-ZOOM HELPER FOR iOS SAFARI ====================
function bindFastNoZoomTap(el, handler) {
  if (!el) return;
  let lastTouchTs = 0;
  el.addEventListener("touchstart", (e) => {
    e.preventDefault();
    lastTouchTs = Date.now();
    el.classList.add("pressed");
    setTimeout(() => el.classList.remove("pressed"), 110);
    handler(e);
  }, { passive: false });

  el.addEventListener("click", (e) => {
    if (Date.now() - lastTouchTs < 500) return;
    handler(e);
  });
}

function initZoomLock() {
  // Block iOS Safari pinch-zoom gestures & double-tap zoom on calculator dock
  document.addEventListener("gesturestart", (e) => e.preventDefault(), { passive: false });
  document.addEventListener("gesturechange", (e) => e.preventDefault(), { passive: false });
  document.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });

  const dock = $("calcDock");
  if (dock) {
    dock.addEventListener("touchend", (e) => {
      e.preventDefault();
    }, { passive: false });
  }
}

// ==================== CALCULATOR KEYPAD LOGIC ====================
function initKeypad() {
  initZoomLock();

  document.querySelectorAll(".calc-key, .calc-mini-btn[data-key]").forEach((btn) => {
    bindFastNoZoomTap(btn, () => handleCalcKey(btn.dataset.key));
  });

  bindFastNoZoomTap($("calcCollapseBtn"), () => {
    state.keypadCollapsed = !state.keypadCollapsed;
    updateKeypadVisibility();
  });

  bindFastNoZoomTap($("calcBarLeft"), () => {
    if (state.keypadCollapsed) {
      state.keypadCollapsed = false;
      updateKeypadVisibility();
    }
  });



  // Physical keyboard support (for desktop convenience)
  document.addEventListener("keydown", (e) => {
    if (state.currentTab !== "tab-fx" && state.currentTab !== "tab-exchange") return;
    if ($("secretModal").classList.contains("open")) return;
    const tag = (document.activeElement?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

    if ((e.key >= "0" && e.key <= "9") || [".", "+", "-", "*", "/"].includes(e.key)) {
      e.preventDefault();
      handleCalcKey(e.key);
    } else if (e.key === "Backspace") {
      e.preventDefault();
      handleCalcKey("BACK");
    } else if (e.key === "Enter" || e.key === "=") {
      e.preventDefault();
      handleCalcKey("=");
    } else if (e.key === "Escape") {
      e.preventDefault();
      handleCalcKey("C");
    }
  });
}

function handleCalcKey(key) {
  const isHome = state.currentTab === "tab-fx";
  let expr = isHome ? state.dualExpr : state.boardExpr;

  if (key === "C") {
    expr = "0";
  } else if (key === "BACK") {
    expr = expr.length > 1 ? expr.slice(0, -1) : "0";
  } else if (key === "=") {
    const val = evaluateExpression(expr);
    expr = formatTransferNumber(val);
  } else if (["+", "-", "*", "/"].includes(key)) {
    if (/[+\-*/]$/.test(expr)) {
      expr = expr.slice(0, -1) + key;
    } else {
      expr += key;
    }
  } else if (key === ".") {
    const lastSegment = expr.split(/[+\-*/]/).pop();
    if (!lastSegment.includes(".")) {
      expr += (lastSegment === "" ? "0." : ".");
    }
  } else {
    // Digit 0-9
    if (expr === "0") expr = key;
    else if (/[+\-*/]0$/.test(expr)) expr = expr.slice(0, -1) + key;
    else if (expr.length < 22) expr += key;
  }

  if (isHome) {
    state.dualExpr = expr;
    renderDualRows();
  } else {
    state.boardExpr = expr;
    renderMultiCurrencyBoard();
  }
  syncKeypadHeader();
}

// ==================== FX DATA & CONVERSION ====================
function getCurrencyObj(code) {
  if (code === "HKD") return HKD_META;
  return state.rules.currencies.find((c) => c.code === code);
}

// Convert amount from `fromCode` to `toCode` using HKD as hub
function convertCurrency(amount, fromCode, toCode) {
  if (fromCode === toCode) return amount;
  const fromPerHKD = state.ratesFromHKD[fromCode] || 1;
  const toPerHKD = state.ratesFromHKD[toCode] || 1;
  const inHKD = amount / fromPerHKD;
  return inHKD * toPerHKD;
}

function foreignToHKDRate(code) {
  const perHKD = state.ratesFromHKD[code];
  return perHKD ? 1 / perHKD : 1;
}

async function loadAppData(bypassCache = false) {
  const qs = bypassCache ? `?t=${Date.now()}` : "";
  const [rulesRes, marketRes] = await Promise.all([
    fetch(`./data/static-rules.json${qs}`),
    fetch(`./data/market.json${qs}`)
  ]);
  state.rules = await rulesRes.json();
  state.baseCurrencies = JSON.parse(JSON.stringify(state.rules.currencies));
  state.market = await marketRes.json();
  applyLocalCurrencyPreferences();

  if (!bypassCache) {
    try {
      const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.fxCache) || "null");
      if (cached && cached.rates) {
        state.ratesFromHKD = { ...FALLBACK_RATES_FROM_HKD, ...cached.rates };
        state.fxUpdatedAt = cached.time || "本機快取";
      }
    } catch (_) {}
  }

  if (!state.rules.currencies.find((c) => c.code === state.selectedCurrency)) {
    state.selectedCurrency = "JPY";
  }
  const cur = getCurrencyObj(state.selectedCurrency);
  state.dualActiveCode = state.selectedCurrency;
  state.dualExpr = String(cur.defaultAmount);

  renderAllModules();
  await fetchLiveFX();
}

async function fetchLiveFX() {
  $("fxSyncBadge").textContent = "更新匯率中...";
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/HKD");
    if (!res.ok) throw new Error("FX error");
    const json = await res.json();
    if (json && json.rates) {
      state.ratesFromHKD = { ...FALLBACK_RATES_FROM_HKD, ...json.rates };
      const now = new Date();
      const stamp = `${String(now.getMonth() + 1).padStart(2, "0")}/${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      state.fxUpdatedAt = stamp;
      localStorage.setItem(STORAGE_KEYS.fxCache, JSON.stringify({ rates: json.rates, time: stamp }));
      $("fxSyncBadge").textContent = `匯率即時 · ${stamp}`;
      updateFXHeaderRate();
      renderDualRows();
      renderMultiCurrencyBoard();
      updatePaymentComparison();
      return;
    }
  } catch (e) {
    $("fxSyncBadge").textContent = `離線模式 · ${state.fxUpdatedAt}`;
  }
}

// ==================== TAB 1: 匯率 (兩款對換 + 定位天氣) ====================
function initFXTab() {
  const chipsWrap = $("currencyChips");
  chipsWrap.innerHTML = "";
  state.rules.currencies.forEach((cur) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cur-chip" + (cur.code === state.selectedCurrency ? " active" : "");
    btn.dataset.code = cur.code;
    btn.innerHTML = `${flagHTML(cur.code, true)}<span>${cur.code}</span>`;
    btn.addEventListener("click", () => selectHomeCurrency(cur.code));
    chipsWrap.appendChild(btn);
  });
  const addChip = document.createElement("button");
  addChip.type = "button";
  addChip.className = "cur-chip add-cur-chip";
  addChip.innerHTML = `<span>＋ / 管理</span>`;
  addChip.addEventListener("click", openAddCurModal);
  chipsWrap.appendChild(addChip);

  $("swapDualOrderBtn").addEventListener("click", () => {
    state.dualHkdFirst = !state.dualHkdFirst;
    renderDualRows();
  });

  $("citySelect").addEventListener("change", (e) => {
    state.gpsActive = false;
    $("gpsBtn").classList.remove("located");
    $("gpsBtnText").textContent = "定位";
    state.selectedCity = e.target.value;
    localStorage.setItem(STORAGE_KEYS.city, state.selectedCity);
    fetchWeatherForCurrentCity();
  });

  $("gpsBtn").addEventListener("click", handleGPSLocate);

  $("jumpToCompareBtn").addEventListener("click", () => {
    const activeVal = evaluateExpression(state.dualExpr);
    let foreignAmt = activeVal;
    if (state.dualActiveCode === "HKD") {
      foreignAmt = convertCurrency(activeVal, "HKD", state.selectedCurrency);
    } else {
      foreignAmt = activeVal * state.activeTaxFactor;
    }
    $("compareCurrency").value = state.selectedCurrency;
    $("compareAmount").value = Math.round(foreignAmt);
    updatePaymentComparison();
    state.keypadCollapsed = true;
    switchTab("tab-exchange");
  });

  selectHomeCurrency(state.selectedCurrency, true);
}

function selectHomeCurrency(code, isInit = false) {
  state.selectedCurrency = code;
  state.activeTaxFactor = 1;
  state.activeTaxLabel = "原價基準";
  localStorage.setItem(STORAGE_KEYS.currency, code);

  if (state.dualActiveCode !== "HKD") {
    state.dualActiveCode = code;
  }

  const cur = getCurrencyObj(code);
  if (!isInit) {
    state.dualActiveCode = code;
    state.dualExpr = String(cur.defaultAmount);
  }

  document.querySelectorAll(".cur-chip").forEach((el) => {
    el.classList.toggle("active", el.dataset.code === code);
  });

  // Tax presets
  const tWrap = $("taxPresets");
  tWrap.innerHTML = "";
  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "chip-btn active";
  resetBtn.textContent = "原價";
  resetBtn.addEventListener("click", () => setTaxFactor(1, "原價基準", resetBtn));
  tWrap.appendChild(resetBtn);

  cur.taxPresets.forEach((p) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-btn";
    b.textContent = p.label;
    b.title = p.note;
    b.addEventListener("click", () => setTaxFactor(p.factor, p.note, b));
    tWrap.appendChild(b);
  });

  // Cities dropdown
  populateCitySelect(cur);

  updateFXHeaderRate();
  renderDualRows();
  syncKeypadHeader();
  if (!state.gpsActive) {
    fetchWeatherForCurrentCity();
  }
}

function populateCitySelect(cur, gpsCustomLabel = "") {
  const citySel = $("citySelect");
  citySel.innerHTML = "";
  if (gpsCustomLabel) {
    const gOpt = document.createElement("option");
    gOpt.value = "__GPS__";
    gOpt.textContent = `📍 ${gpsCustomLabel}`;
    citySel.appendChild(gOpt);
  }
  cur.cities.forEach((c) => {
    const opt = document.createElement("option");
    opt.value = c.name;
    opt.textContent = c.name;
    citySel.appendChild(opt);
  });

  if (gpsCustomLabel) {
    citySel.value = "__GPS__";
  } else {
    const matched = cur.cities.find((c) => c.name === state.selectedCity);
    citySel.value = matched ? matched.name : cur.cities[0].name;
    state.selectedCity = citySel.value;
    localStorage.setItem(STORAGE_KEYS.city, state.selectedCity);
  }
}

function setTaxFactor(factor, label, btnEl) {
  state.activeTaxFactor = factor;
  state.activeTaxLabel = label;
  document.querySelectorAll("#taxPresets .chip-btn").forEach((b) => b.classList.remove("active"));
  btnEl.classList.add("active");
  $("taxAppliedHint").textContent = label;
  renderDualRows();
}

function updateFXHeaderRate() {
  const cur = getCurrencyObj(state.selectedCurrency);
  const rate = foreignToHKDRate(cur.code);
  const unitVal = (rate * cur.unit).toFixed(cur.unit === 1 ? 3 : 2);
  $("liveRateLabel").textContent = `${cur.unit} ${cur.code} ≈ ${unitVal} HKD`;
  $("taxAppliedHint").textContent = state.activeTaxLabel;
}

function renderDualRows() {
  const wrap = $("dualList");
  wrap.innerHTML = "";
  const foreignCode = state.selectedCurrency;
  const order = state.dualHkdFirst ? ["HKD", foreignCode] : [foreignCode, "HKD"];
  const activeVal = evaluateExpression(state.dualExpr);
  const exprHasOp = hasOperator(state.dualExpr);

  order.forEach((code) => {
    const meta = getCurrencyObj(code);
    const isActive = state.dualActiveCode === code;
    let displayVal = "";

    if (isActive) {
      displayVal = exprHasOp ? formatMoneyDisplay(activeVal, code) : state.dualExpr;
    } else {
      let computed = 0;
      if (state.dualActiveCode === foreignCode && code === "HKD") {
        computed = convertCurrency(activeVal * state.activeTaxFactor, foreignCode, "HKD");
      } else if (state.dualActiveCode === "HKD" && code === foreignCode) {
        computed = convertCurrency(activeVal, "HKD", foreignCode) / state.activeTaxFactor;
      }
      displayVal = formatMoneyDisplay(computed, code);
    }

    const row = document.createElement("div");
    row.className = "cur-row" + (isActive ? " active" : "");
    const gpsPin = (state.gpsCurrencyCode && state.gpsCurrencyCode === code) ? `<span class="gps-pin-tag">📍</span>` : "";

    row.innerHTML = `
      <div class="cur-row-left">
        ${flagHTML(code)}
        <div class="cur-code-wrap">
          <span class="cur-code">${code}</span>
          ${gpsPin}
        </div>
      </div>
      <div class="cur-row-right">
        ${isActive && exprHasOp ? `<div class="cur-expr-sub">${prettyExpr(state.dualExpr)} =</div>` : ""}
        <div class="cur-amount-line">
          <span class="cur-amount">${displayVal}</span>
          ${isActive ? '<span class="cursor-caret"></span>' : ""}
        </div>
        <div class="cur-sub-name">${meta.name} ${meta.symbol}</div>
      </div>
    `;

    row.addEventListener("click", () => {
      // If clicking the inactive row -> transfer current numeric amount to that row & activate it!
      if (!isActive) {
        const currentNum = evaluateExpression(state.dualExpr);
        state.dualActiveCode = code;
        state.dualExpr = formatTransferNumber(currentNum);
        renderDualRows();
      }
      state.keypadCollapsed = false;
      updateKeypadVisibility();
    });

    wrap.appendChild(row);
  });
}

// ==================== GPS AUTO WEATHER + AUTO CURRENCY ====================
async function handleGPSLocate() {
  if (!navigator.geolocation) {
    alert("你的瀏覽器不支援定位功能");
    return;
  }
  $("gpsBtnText").textContent = "定位中...";
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude, longitude } = pos.coords;
      state.gpsLat = latitude;
      state.gpsLon = longitude;
      state.gpsActive = true;

      let cityName = "目前位置";
      let countryCode = "";
      try {
        const geoRes = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=zh-HK`);
        const geo = await geoRes.json();
        countryCode = (geo.countryCode || "").toUpperCase();
        cityName = geo.city || geo.locality || geo.principalSubdivision || "目前位置";
      } catch (_) {}

      state.gpsCityName = cityName;
      state.gpsCountryCode = countryCode;

      // Determine matching currency
      if (countryCode === "HK") {
        state.gpsCurrencyCode = "HKD";
        $("fxMemoryBadge").textContent = `📍 已定位：${cityName}`;
        populateCitySelect(getCurrencyObj(state.selectedCurrency), cityName);
      } else {
        const matchedCur = state.rules.currencies.find((c) => (c.countryCodes || []).includes(countryCode));
        if (matchedCur) {
          state.gpsCurrencyCode = matchedCur.code;
          $("fxMemoryBadge").textContent = `📍 自動跳轉 ${matchedCur.name}`;
          selectHomeCurrency(matchedCur.code, false);
          populateCitySelect(matchedCur, cityName);
        } else {
          state.gpsCurrencyCode = "";
          $("fxMemoryBadge").textContent = `📍 已定位：${cityName}`;
          populateCitySelect(getCurrencyObj(state.selectedCurrency), cityName);
        }
      }

      $("gpsBtn").classList.add("located");
      $("gpsBtnText").textContent = "已定位";
      renderDualRows();
      renderMultiCurrencyBoard();
      await fetchWeatherByCoords(latitude, longitude);
    },
    (err) => {
      $("gpsBtnText").textContent = "定位失敗";
      setTimeout(() => { $("gpsBtnText").textContent = "定位"; }, 2200);
      alert("未能取得定位權限，請確認手機已允許瀏覽器使用位置服務。");
    },
    { enableHighAccuracy: false, timeout: 9000 }
  );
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
  await fetchWeatherByCoords(city.lat, city.lon);
}

async function fetchWeatherByCoords(lat, lon) {
  $("weatherDesc").textContent = "更新中";
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code&timezone=auto`;
    const res = await fetch(url);
    const data = await res.json();
    const cw = data.current;
    const [icon, desc] = WMO_MAP[cw.weather_code] || ["🌤️", "多雲"];
    $("weatherIcon").textContent = icon;
    $("weatherDesc").textContent = desc;
    $("weatherTemp").textContent = `${Math.round(cw.temperature_2m)}°C`;
    $("weatherMeta").textContent = `體感 ${Math.round(cw.apparent_temperature)}°C · 濕度 ${cw.relative_humidity_2m}%`;
  } catch (e) {
    $("weatherDesc").textContent = "離線";
    $("weatherTemp").textContent = "--°";
    $("weatherMeta").textContent = "未能讀取當地天氣";
  }
}

// ==================== TAB 2: 唱錢 (極簡多幣同屏換算 + 找換店 + 刷卡/ATM) ====================
function initExchangeTab() {
  $("toggleExtraCurBtn").addEventListener("click", () => {
    state.boardShowAll = !state.boardShowAll;
    $("toggleExtraCurBtn").textContent = state.boardShowAll ? "只看熱門" : "展開全部";
    renderMultiCurrencyBoard();
  });

  $("toggleEditCurBtn").addEventListener("click", () => {
    state.boardEditMode = !state.boardEditMode;
    const btn = $("toggleEditCurBtn");
    btn.classList.toggle("edit-active", state.boardEditMode);
    btn.textContent = state.boardEditMode ? "✓ 完成" : "🗑️ 管理";
    $("boardHintLine").textContent = state.boardEditMode
      ? "點按右邊「✕ 刪除」即可由本機清單移除（只影響你這部手機）"
      : "點擊任何貨幣即把目前數值轉去該幣種並重算全部（支援 + − × ÷）";
    renderMultiCurrencyBoard();
  });

  renderMultiCurrencyBoard();

  const changerSel = $("changerCurrencySelect");
  changerSel.innerHTML = "";
  const allCatalogForNames = [...state.baseCurrencies, ...EXTRA_CURRENCY_CATALOG];
  Object.keys(state.market.moneyChangers).forEach((code) => {
    const cur = allCatalogForNames.find((c) => c.code === code);
    const opt = document.createElement("option");
    opt.value = code;
    opt.textContent = cur ? `${cur.name} (${code})` : code;
    changerSel.appendChild(opt);
  });
  changerSel.value = state.market.moneyChangers[state.selectedCurrency] ? state.selectedCurrency : "JPY";
  changerSel.addEventListener("change", renderMoneyChangers);
  $("changerAreaSelect").addEventListener("change", renderMoneyChangers);
  renderMoneyChangers();

  const compSel = $("compareCurrency");
  compSel.innerHTML = "";
  state.rules.currencies.forEach((cur) => {
    const opt = document.createElement("option");
    opt.value = cur.code;
    opt.textContent = `${cur.name} (${cur.code})`;
    compSel.appendChild(opt);
  });
  compSel.value = state.selectedCurrency;
  compSel.addEventListener("change", updatePaymentComparison);
  $("compareAmount").addEventListener("input", updatePaymentComparison);
  updatePaymentComparison();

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

function renderMultiCurrencyBoard() {
  const wrap = $("multiCurrencyList");
  wrap.innerHTML = "";
  const activeSet = new Set(["HKD", ...state.rules.currencies.map((c) => c.code)]);
  const allCodes = ["HKD", ...state.rules.currencies.map((c) => c.code)];
  const customCodes = state.rules.currencies.filter((c) => c.isCustom).map((c) => c.code);
  const coreVisible = CORE_BOARD_CODES.filter((c) => activeSet.has(c));
  const corePlusCustom = [...new Set([...coreVisible, ...customCodes])];
  const codes = state.boardShowAll ? allCodes : corePlusCustom;
  const activeVal = evaluateExpression(state.boardExpr);
  const exprHasOp = hasOperator(state.boardExpr);

  codes.forEach((code) => {
    const meta = getCurrencyObj(code);
    if (!meta) return;
    const isActive = state.boardActiveCode === code;
    const val = isActive ? activeVal : convertCurrency(activeVal, state.boardActiveCode, code);
    const displayVal = isActive && !exprHasOp ? state.boardExpr : formatMoneyDisplay(val, code);
    const gpsPin = (state.gpsCurrencyCode === code || (!state.gpsCurrencyCode && code === "HKD"))
      ? `<span class="gps-pin-tag">📍</span>` : "";

    const row = document.createElement("div");
    row.className = "cur-row" + (isActive ? " active" : "");
    row.innerHTML = `
      <div class="cur-row-left">
        ${flagHTML(code)}
        <div class="cur-code-wrap">
          <span class="cur-code">${code}</span>
          ${gpsPin}
        </div>
      </div>
      <div class="cur-row-right">
        ${isActive && exprHasOp ? `<div class="cur-expr-sub">${prettyExpr(state.boardExpr)} =</div>` : ""}
        <div class="cur-amount-line">
          <span class="cur-amount">${displayVal}</span>
          ${isActive && !state.boardEditMode ? '<span class="cursor-caret"></span>' : ""}
        </div>
        <div class="cur-sub-name">${meta.name} ${meta.symbol}</div>
      </div>
      ${state.boardEditMode && code !== "HKD" ? `<button type="button" class="row-del-btn" data-del="${code}">✕ 刪除</button>` : ""}
    `;

    if (state.boardEditMode && code !== "HKD") {
      const delBtn = row.querySelector(".row-del-btn");
      if (delBtn) {
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          removeCurrencyLocally(code);
        });
      }
    } else {
      row.addEventListener("click", () => {
        if (!isActive) {
          const currentNum = evaluateExpression(state.boardExpr);
          state.boardActiveCode = code;
          state.boardExpr = formatTransferNumber(currentNum);
          renderMultiCurrencyBoard();
        }
        state.keypadCollapsed = false;
        updateKeypadVisibility();
      });
    }

    wrap.appendChild(row);
  });

  $("quoteUpdateLabel").textContent = `市場中間價 · ${state.fxUpdatedAt}`;
}

function matchDistrictFilter(shopRow, filterVal) {
  if (filterVal === "ALL") return true;
  const text = `${shopRow.shop || ""} ${shopRow.area || ""}`;
  if (filterVal === "NT_WEST") return /(元朗|屯門|天水圍|錦上路|洪水橋)/.test(text);
  if (filterVal === "NT_OTHER") return /(沙田|荃灣|葵涌|葵芳|上水|粉嶺|大埔|將軍澳|馬鞍山|青衣|東涌|大圍|火炭)/.test(text);
  if (filterVal === "KLN") return /(旺角|尖沙咀|深水埗|油麻地|觀塘|荔枝角|九龍灣|彩虹|佐敦|太子|紅磡|長沙灣|黃大仙|九龍城|樂富|土瓜灣|美孚|新蒲崗)/.test(text);
  if (filterVal === "HKI") return /(中環|上環|銅鑼灣|灣仔|北角|太古|柴灣|西環|堅尼地城|金鐘|天后|炮台山|香港仔|鰂魚涌|筲箕灣)/.test(text);
  if (filterVal === "BANK") return /(銀行|網上|電匯|HSBC|BOCHK|恒生|渣打|花旗|DBS)/i.test(text);
  return true;
}

function renderMoneyChangers() {
  const code = $("changerCurrencySelect").value;
  const areaFilter = $("changerAreaSelect")?.value || "ALL";
  const allRows = [...(state.market.moneyChangers[code] || [])].sort((a, b) => a.sellHKD - b.sellHKD);
  const rows = allRows.filter((r) => matchDistrictFilter(r, areaFilter));

  $("changerCountBadge").textContent = `${rows.length} 間`;
  const curMeta = [...state.baseCurrencies, ...EXTRA_CURRENCY_CATALOG].find((c) => c.code === code);
  const curLabel = curMeta ? curMeta.name : code;
  const cleanNote = String(state.market.sourceNote || "")
    .replace(/GitHub\s*Actions\s*\+?\s*/gi, "")
    .replace(/GitHub\s*/gi, "")
    .trim();
  const sellTh = $("changerSellTh");
  const buyTh = $("changerBuyTh");
  if (sellTh) sellTh.textContent = `賣出 (1 ${code}→HKD)`;
  if (buyTh) buyTh.textContent = `買入 (HKD)`;
  $("marketSourceNote").innerHTML = `<span class="changer-unit-pill">報價基準：1 ${code} (${curLabel}) = 港幣 HKD</span><br/>更新：${state.market.updatedAt}${cleanNote ? ` · ${cleanNote.replace(/\s*\([^)]*HKT\)\s*/g, "").trim()}` : ""}`;

  const tbody = $("changerTableBody");
  tbody.innerHTML = "";
  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="small-muted" style="text-align:center;padding:16px 8px;">呢個地區暫無此貨幣牌價，可切換「全部地區」或按下方分區格價連結查詢。</td></tr>`;
    return;
  }

  rows.forEach((r, idx) => {
    const tr = document.createElement("tr");
    const decimals = r.sellHKD < 0.002 ? 6 : r.sellHKD < 0.02 ? 5 : r.sellHKD < 1 ? 4 : 3;
    tr.innerHTML = `
      <td>
        <strong>${r.shop}</strong>${idx === 0 ? '<span class="best-tag">最抵唱</span>' : ''}
        <div class="small-muted">${r.area}${r.updated ? `<span class="shop-time-tag">· ${r.updated}</span>` : ""}</div>
      </td>
      <td><strong>${r.sellHKD.toFixed(decimals)}</strong></td>
      <td class="small-muted">${r.buyHKD.toFixed(decimals)}</td>
      <td><a href="${r.url}" target="_blank" rel="noopener" class="ext-chip">牌價</a></td>
    `;
    tbody.appendChild(tr);
  });
}

function updatePaymentComparison() {
  const code = $("compareCurrency").value || "JPY";
  const amount = parseFloat($("compareAmount").value) || 0;
  const baseRate = foreignToHKDRate(code);
  const baseHKD = amount * baseRate;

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

// ==================== TAB 5: 哩數 (6大銀行摺疊轉換器) ====================
function getMilesBanks() {
  return state.rules.milesBanks || [];
}

function ensureBankState(bank) {
  if (!state.milesBankState[bank.id]) {
    state.milesBankState[bank.id] = {
      cardId: bank.cards[0].id,
      mode: "pointsToMiles", // or "milesToPoints"
      inputVal: String(bank.defaultInput || 10000),
      targetHint: ""
    };
  }
  return state.milesBankState[bank.id];
}

function calcRedemptionFee(card, miles) {
  if (!miles || miles <= 0 || card.feeType === "free") {
    return { amount: 0, text: "HK$ 0 (豁免)" };
  }
  if (card.feeType === "flat") {
    return { amount: card.feeRate, text: `HK$ ${card.feeRate.toLocaleString()} / 次` };
  }
  if (card.feeType === "per5000") {
    let fee = Math.ceil(miles / 5000) * card.feeRate;
    if (card.feeMin && fee < card.feeMin) fee = card.feeMin;
    if (card.feeMax && fee > card.feeMax) fee = card.feeMax;
    return { amount: fee, text: `HK$ ${fee.toLocaleString()}` };
  }
  return { amount: 0, text: "視乎銀行條款" };
}

function formatRatioPill(card) {
  if (card.unitsPer1000 === 50) return "$1 RC = 20 里";
  if (card.unitsPer1000 === 100 && card.unitName.includes("RC")) return "$1 RC = 10 里";
  if (card.unitName.includes("簽賬")) return `HK$${card.unitsPer1000 / 1000} = 1 里`;
  return `${card.unitsPer1000.toLocaleString()} ${card.unitName} = 1,000 里`;
}

function initMilesTab() {
  renderMilesAccordion();

  document.querySelectorAll(".mini-seg").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".mini-seg").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.tripMultiplier = parseInt(btn.dataset.trip, 10);
      renderMilesDestinations();
    });
  });

  $("milesChartNote").textContent = state.rules.dbs.chartNote + " 點擊任意艙等數字（經濟／特選／商務／頭等）即反計所需積分。";
  renderMilesDestinations();
}

function renderMilesAccordion() {
  const wrap = $("milesAccordionList");
  if (!wrap) return;
  wrap.innerHTML = "";

  getMilesBanks().forEach((bank) => {
    const bState = ensureBankState(bank);
    const isOpen = state.openMilesBankId === bank.id;
    const card = bank.cards.find((c) => c.id === bState.cardId) || bank.cards[0];

    const wrapper = document.createElement("div");
    wrapper.className = "bank-acc-card" + (isOpen ? " open" : "");
    wrapper.id = `bank-acc-${bank.id}`;

    const optionsHtml = bank.cards
      .map((c) => `<option value="${c.id}" ${c.id === card.id ? "selected" : ""}>${c.name}</option>`)
      .join("");

    wrapper.innerHTML = `
      <button type="button" class="bank-acc-head" data-bank-toggle="${bank.id}">
        <div class="bank-acc-left">
          <span class="bank-dot" style="background:${bank.color}"></span>
          <div style="min-width:0;">
            <div class="bank-acc-title-row">
              <span class="bank-acc-name">${bank.name}</span>
              <span class="bank-acc-tag">${bank.shortBadge}</span>
            </div>
            <div class="bank-acc-summary">${bank.summary}</div>
          </div>
        </div>
        <span class="bank-acc-chevron">▼</span>
      </button>
      <div class="bank-acc-body">
        <div class="bank-ratio-row">
          <span class="small-muted">選擇卡種</span>
          <span class="pill-badge" data-role="ratioBadge">${formatRatioPill(card)}</span>
        </div>
        <div class="field">
          <select data-role="cardSelect" aria-label="${bank.name} 卡種">${optionsHtml}</select>
        </div>
        <div class="mode-toggle" data-role="modeToggle">
          <button type="button" class="seg-btn ${bState.mode === "pointsToMiles" ? "active" : ""}" data-mode="pointsToMiles">${card.unitName} → 哩數</button>
          <button type="button" class="seg-btn ${bState.mode === "milesToPoints" ? "active" : ""}" data-mode="milesToPoints">目標哩數 → 需要${card.unitName}</button>
        </div>
        <div class="field" style="margin-top: 12px;">
          <label data-role="inputLabel"></label>
          <input type="number" inputmode="decimal" data-role="valInput" value="${bState.inputVal}" class="fx-big-input" />
        </div>
        <div class="result-banner">
          <div class="result-main">
            <span class="result-label" data-role="resLabel">可兌換飛行哩數</span>
            <span class="result-val accent" data-role="resMain">--</span>
          </div>
          <div class="result-sub-grid">
            <div>
              <span class="small-muted">預計手續費</span>
              <strong data-role="feeOut">--</strong>
            </div>
            <div>
              <span class="small-muted">儲里參考</span>
              <strong data-role="earnRef">${card.earnRef}</strong>
            </div>
          </div>
        </div>
        <p class="note-line" data-role="cardNote" style="margin: 10px 0 0;"></p>
      </div>
    `;

    // Toggle open/close on header click (accordion behavior)
    wrapper.querySelector(`[data-bank-toggle="${bank.id}"]`).addEventListener("click", () => {
      state.openMilesBankId = state.openMilesBankId === bank.id ? null : bank.id;
      renderMilesAccordion();
    });

    // Card select change
    const sel = wrapper.querySelector('[data-role="cardSelect"]');
    sel.addEventListener("change", (e) => {
      bState.cardId = e.target.value;
      const newCard = bank.cards.find((c) => c.id === bState.cardId) || bank.cards[0];
      // Update toggle button labels to match card unitName (e.g. DBS$ vs COMPASS$, or 簽賬 HK$ vs 360° 積分)
      const btns = wrapper.querySelectorAll('[data-role="modeToggle"] .seg-btn');
      btns[0].textContent = `${newCard.unitName} → 哩數`;
      btns[1].textContent = `目標哩數 → 需要${newCard.unitName}`;
      updateSingleBankResult(bank, wrapper);
    });

    // Mode toggle
    wrapper.querySelectorAll('[data-role="modeToggle"] .seg-btn').forEach((btn) => {
      btn.addEventListener("click", () => {
        bState.mode = btn.dataset.mode;
        bState.targetHint = "";
        wrapper.querySelectorAll('[data-role="modeToggle"] .seg-btn').forEach((b) => {
          b.classList.toggle("active", b.dataset.mode === bState.mode);
        });
        const inputEl = wrapper.querySelector('[data-role="valInput"]');
        if (bState.mode === "pointsToMiles") {
          bState.inputVal = String(bank.defaultInput);
        } else {
          bState.inputVal = "13000";
        }
        inputEl.value = bState.inputVal;
        updateSingleBankResult(bank, wrapper);
      });
    });

    // Numeric input
    wrapper.querySelector('[data-role="valInput"]').addEventListener("input", (e) => {
      bState.inputVal = e.target.value;
      updateSingleBankResult(bank, wrapper);
    });

    updateSingleBankResult(bank, wrapper);
    wrap.appendChild(wrapper);
  });
}

function updateSingleBankResult(bank, cardEl) {
  const bState = ensureBankState(bank);
  const card = bank.cards.find((c) => c.id === bState.cardId) || bank.cards[0];
  const val = parseFloat(bState.inputVal) || 0;

  cardEl.querySelector('[data-role="ratioBadge"]').textContent = formatRatioPill(card);
  cardEl.querySelector('[data-role="earnRef"]').textContent = card.earnRef;
  cardEl.querySelector('[data-role="cardNote"]').textContent = `支援計劃：${bank.programs.join(" / ")}。${card.feeNote}。`;

  const inputLabel = cardEl.querySelector('[data-role="inputLabel"]');
  const resLabel = cardEl.querySelector('[data-role="resLabel"]');
  const resMain = cardEl.querySelector('[data-role="resMain"]');

  let miles = 0;
  if (bState.mode === "pointsToMiles") {
    inputLabel.textContent = `輸入現有 ${card.unitName}`;
    miles = Math.floor((val / card.unitsPer1000) * 1000);
    resLabel.textContent = "可兌換 / 賺取飛行哩數";
    resMain.textContent = `${miles.toLocaleString()} 里`;
  } else {
    inputLabel.textContent = bState.targetHint
      ? `目標哩數（${bState.targetHint}）`
      : "輸入目標飛行哩數";
    miles = val;
    const reqUnits = Math.ceil((val / 1000) * card.unitsPer1000);
    resLabel.textContent = `換 ${val.toLocaleString()} 里需要`;
    resMain.textContent = `${reqUnits.toLocaleString()} ${card.unitName}`;
  }

  const fee = calcRedemptionFee(card, miles);
  cardEl.querySelector('[data-role="feeOut"]').textContent = fee.text;
}

function applyMilesTargetToOpenBank(milesVal, hintText) {
  const banks = getMilesBanks();
  const targetId = state.openMilesBankId || banks[0]?.id || "dbs";
  const bank = banks.find((b) => b.id === targetId) || banks[0];
  if (!bank) return;

  state.openMilesBankId = bank.id;
  const bState = ensureBankState(bank);
  bState.mode = "milesToPoints";
  bState.inputVal = String(milesVal);
  bState.targetHint = hintText;
  renderMilesAccordion();

  const el = $(`bank-acc-${bank.id}`);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
}

function renderMilesDestinations() {
  const tbody = $("milesDestBody");
  tbody.innerHTML = "";
  const mult = state.tripMultiplier;
  const tripText = mult === 1 ? "單程" : "來回";

  state.rules.dbs.destinations.forEach((d) => {
    const econ = d.econ * mult;
    const pey = d.pey * mult;
    const biz = d.biz * mult;
    const first = d.first ? d.first * mult : null;
    const diffHtml = d.difficulty ? `<span class="diff-tag">${d.difficulty}</span>` : "";

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>
        <div style="display:flex;align-items:center;gap:5px;">
          ${flagHTML(d.flag, true)}
          <strong>${d.cities}</strong>
        </div>
        <div class="small-muted">${d.region} (${tripText})${diffHtml}</div>
      </td>
      <td><button type="button" class="cabin-btn econ" data-miles="${econ}" data-cabin="經濟艙">${econ.toLocaleString()}</button></td>
      <td><button type="button" class="cabin-btn pey" data-miles="${pey}" data-cabin="特選經濟">${pey.toLocaleString()}</button></td>
      <td><button type="button" class="cabin-btn biz" data-miles="${biz}" data-cabin="商務艙">${biz.toLocaleString()}</button></td>
      <td>${first ? `<button type="button" class="cabin-btn first" data-miles="${first}" data-cabin="頭等艙">${first.toLocaleString()}</button>` : `<span class="small-muted">—</span>`}</td>
    `;

    tr.querySelectorAll(".cabin-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const m = Number(btn.dataset.miles);
        const cabin = btn.dataset.cabin;
        applyMilesTargetToOpenBank(m, `${d.cities} ${tripText}${cabin}`);
      });
    });

    tbody.appendChild(tr);
  });
}

// ==================== SECRET DOOR CONSOLE (Triple-Tap R! Logo) ====================
function initSecretConsole() {
  bindFastNoZoomTap($("rLogoBtn"), () => {
    state.logoTapCount += 1;
    clearTimeout(state.logoTapTimer);
    if (state.logoTapCount >= 3) {
      state.logoTapCount = 0;
      openSecretModal();
    } else {
      state.logoTapTimer = setTimeout(() => {
        state.logoTapCount = 0;
      }, 1200);
    }
  });

  $("closeSecretBtn").addEventListener("click", closeSecretModal);
  $("secretModal").addEventListener("click", (e) => {
    if (e.target === $("secretModal")) closeSecretModal();
  });

  $("runPingBtn").addEventListener("click", runLiveDiagnostics);
  $("forceReloadBtn").addEventListener("click", async () => {
    $("forceReloadBtn").textContent = "🔄 強制更新中...";
    await loadAppData(true);
    await runLiveDiagnostics();
    renderSecretDataStatus();
    $("forceReloadBtn").textContent = "✅ 已強制更新最新數據";
    setTimeout(() => { $("forceReloadBtn").textContent = "🔄 強制抓最新匯率＋數據"; }, 2200);
  });

  $("clearCacheBtn").addEventListener("click", () => {
    Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
    alert("已清除 R! Money 本機快取，網頁將重新載入。");
    location.reload();
  });
}

function openSecretModal() {
  $("secretModal").classList.add("open");
  $("secretModal").setAttribute("aria-hidden", "false");
  renderSecretDataStatus();
  runLiveDiagnostics();
}

function closeSecretModal() {
  $("secretModal").classList.remove("open");
  $("secretModal").setAttribute("aria-hidden", "true");
}

function renderSecretDataStatus() {
  const ai = state.market?.aiStatus || {};
  const badge = $("diagAiBadge");
  badge.textContent = (ai.status || "STANDBY").toUpperCase();

  const aiList = $("diagAiList");
  const sourcesHtml = (ai.sources || []).map((s) =>
    `<div class="diag-row"><span>└ ${s.name}</span><span class="diag-val ${s.status === "ok" ? "diag-ok" : "diag-warn"}">${s.detail}</span></div>`
  ).join("");

  aiList.innerHTML = `
    <div class="diag-row"><span>引擎 / 模型</span><span class="diag-val">${ai.provider || "Groq"} · ${ai.model || "待接通"}</span></div>
    <div class="diag-row"><span>上次自動執行</span><span class="diag-val">${ai.lastRun || "未執行"}</span></div>
    <div class="diag-row"><span>處理備註</span><span class="diag-val">${ai.summary || "-"}</span></div>
    ${sourcesHtml}
  `;

  const changerCurrencies = Object.keys(state.market?.moneyChangers || {}).length;
  const changerRows = Object.values(state.market?.moneyChangers || {}).reduce((acc, arr) => acc + arr.length, 0);
  const depRows = (state.market?.timeDeposits || []).length;
  const goldRows = (state.market?.goldPrices || []).length;

  $("diagDataList").innerHTML = `
    <div class="diag-row"><span>市場資料模式</span><span class="diag-val">${state.market?.sourceMode || "-"} (${state.market?.updatedAt || "-"})</span></div>
    <div class="diag-row"><span>找換店報價</span><span class="diag-val">${changerCurrencies} 幣種 / ${changerRows} 筆</span></div>
    <div class="diag-row"><span>香港銀行定期</span><span class="diag-val">${depRows} 筆方案</span></div>
    <div class="diag-row"><span>香港金行牌價</span><span class="diag-val">${goldRows} 間金行</span></div>
    <div class="diag-row"><span>本機記憶貨幣</span><span class="diag-val">${state.selectedCurrency} (${state.selectedCity || "預設"})</span></div>
    <div class="diag-row"><span>匯率快取時間</span><span class="diag-val">${state.fxUpdatedAt}</span></div>
  `;

  $("pingGps").textContent = state.gpsActive
    ? `🟢 ${state.gpsCityName} (${state.gpsCountryCode || "OK"})`
    : "⚪ 尚未按定位";

  const swEl = $("pingSw");
  if (swEl) {
    if (!("serviceWorker" in navigator)) {
      swEl.textContent = "⚪ 瀏覽器不支援";
    } else if (navigator.serviceWorker.controller) {
      swEl.textContent = "🟢 已啟用（無網可開）";
      swEl.className = "diag-val diag-ok";
    } else {
      swEl.textContent = "🟡 初次載入中（重整後生效）";
      swEl.className = "diag-val diag-warn";
    }
  }
}

async function pingEndpoint(url) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, { cache: "no-store" });
    const ms = Math.round(performance.now() - t0);
    if (res.ok) return { ok: true, text: `🟢 正常 (${ms}ms)` };
    return { ok: false, text: `🟠 HTTP ${res.status} (${ms}ms)` };
  } catch (e) {
    return { ok: false, text: "🔴 連線失敗" };
  }
}

async function runLiveDiagnostics() {
  $("pingFx").textContent = "檢測中...";
  $("pingWeather").textContent = "檢測中...";
  $("pingMarket").textContent = "檢測中...";

  const [fxRes, wRes, mRes] = await Promise.all([
    pingEndpoint("https://open.er-api.com/v6/latest/HKD"),
    pingEndpoint("https://api.open-meteo.com/v1/forecast?latitude=22.3193&longitude=114.1694&current=temperature_2m"),
    pingEndpoint(`./data/market.json?t=${Date.now()}`)
  ]);

  $("pingFx").textContent = fxRes.text;
  $("pingFx").className = "diag-val " + (fxRes.ok ? "diag-ok" : "diag-err");

  $("pingWeather").textContent = wRes.text;
  $("pingWeather").className = "diag-val " + (wRes.ok ? "diag-ok" : "diag-err");

  $("pingMarket").textContent = mRes.text;
  $("pingMarket").className = "diag-val " + (mRes.ok ? "diag-ok" : "diag-err");
}


// ==================== LOCAL PERSONAL CURRENCY MANAGER (Add / Delete / Reset) ====================
function getSavedCustomList() {
  try {
    const arr = JSON.parse(localStorage.getItem(STORAGE_KEYS.customCurrencies) || "[]");
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function saveCustomList(arr) {
  localStorage.setItem(STORAGE_KEYS.customCurrencies, JSON.stringify(arr));
}

function getHiddenList() {
  try {
    const arr = JSON.parse(localStorage.getItem(STORAGE_KEYS.hiddenCurrencies) || "[]");
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function saveHiddenList(arr) {
  localStorage.setItem(STORAGE_KEYS.hiddenCurrencies, JSON.stringify(arr));
}

function buildCustomCurrencyObj(code, customName = "") {
  const upper = String(code || "").trim().toUpperCase();
  const baseMatch = state.baseCurrencies.find((c) => c.code === upper);
  if (baseMatch) return JSON.parse(JSON.stringify(baseMatch));
  const preset = EXTRA_CURRENCY_CATALOG.find((c) => c.code === upper);
  if (preset) return { ...preset, isCustom: true };
  return {
    code: upper,
    name: customName || upper,
    symbol: upper,
    countryCodes: [],
    unit: 1,
    defaultAmount: 100,
    cities: [{ name: "香港 (參考)", lat: 22.3193, lon: 114.1694 }],
    taxPresets: [],
    isCustom: true
  };
}

function applyLocalCurrencyPreferences() {
  const hiddenSet = new Set(getHiddenList());
  // Start from built-in currencies minus hidden ones
  let list = state.baseCurrencies
    .filter((c) => !hiddenSet.has(c.code))
    .map((c) => JSON.parse(JSON.stringify(c)));

  // Append user's local custom currencies
  for (const item of getSavedCustomList()) {
    const code = typeof item === "string" ? item : item.code;
    const name = typeof item === "string" ? "" : item.name;
    if (!code || hiddenSet.has(code)) continue;
    if (!list.some((c) => c.code === code)) {
      list.push(buildCustomCurrencyObj(code, name));
    }
  }

  // Safety: never allow empty list (keep JPY at minimum)
  if (list.length === 0 && state.baseCurrencies.length > 0) {
    list = [JSON.parse(JSON.stringify(state.baseCurrencies[0]))];
  }
  state.rules.currencies = list;
}

function addCurrencyLocally(code, customName = "") {
  const upper = String(code || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(upper) || upper === "HKD") {
    alert("請輸入有效的 3 位貨幣代碼（例如 VND、MYR、MOP）");
    return;
  }

  // Un-hide if it was previously hidden
  const nextHidden = getHiddenList().filter((c) => c !== upper);
  saveHiddenList(nextHidden);

  const isBuiltIn = state.baseCurrencies.some((c) => c.code === upper);
  if (!isBuiltIn) {
    const saved = getSavedCustomList();
    if (!saved.some((x) => (typeof x === "string" ? x : x.code) === upper)) {
      const obj = buildCustomCurrencyObj(upper, customName);
      saved.push({ code: upper, name: obj.name });
      saveCustomList(saved);
    }
  }

  applyLocalCurrencyPreferences();
  refreshCurrencyUI();
  renderAddCurModalContent();
}

function removeCurrencyLocally(code) {
  const upper = String(code || "").toUpperCase();
  if (upper === "HKD") return;
  if (state.rules.currencies.length <= 1) {
    alert("最少需要保留 1 種外幣以便換算。");
    return;
  }

  const isBuiltIn = state.baseCurrencies.some((c) => c.code === upper);
  if (isBuiltIn) {
    const hidden = getHiddenList();
    if (!hidden.includes(upper)) {
      hidden.push(upper);
      saveHiddenList(hidden);
    }
  } else {
    const saved = getSavedCustomList().filter((x) => (typeof x === "string" ? x : x.code) !== upper);
    saveCustomList(saved);
  }

  applyLocalCurrencyPreferences();

  const fallbackCode = state.rules.currencies[0]?.code || "JPY";
  if (state.selectedCurrency === upper) {
    state.selectedCurrency = fallbackCode;
    localStorage.setItem(STORAGE_KEYS.currency, fallbackCode);
    selectHomeCurrency(fallbackCode);
  }
  if (state.boardActiveCode === upper) {
    state.boardActiveCode = "HKD";
  }
  refreshCurrencyUI();
  renderAddCurModalContent();
}

function resetLocalCurrencies() {
  localStorage.removeItem(STORAGE_KEYS.hiddenCurrencies);
  localStorage.removeItem(STORAGE_KEYS.customCurrencies);
  applyLocalCurrencyPreferences();
  refreshCurrencyUI();
  renderAddCurModalContent();
}

function refreshCurrencyUI() {
  const chipsWrap = $("currencyChips");
  if (chipsWrap) {
    chipsWrap.innerHTML = "";
    state.rules.currencies.forEach((cur) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cur-chip" + (cur.code === state.selectedCurrency ? " active" : "");
      btn.dataset.code = cur.code;
      btn.innerHTML = `${flagHTML(cur.code, true)}<span>${cur.code}</span>`;
      btn.addEventListener("click", () => selectHomeCurrency(cur.code));
      chipsWrap.appendChild(btn);
    });
    const addChip = document.createElement("button");
    addChip.type = "button";
    addChip.className = "cur-chip add-cur-chip";
    addChip.innerHTML = `<span>＋ / 管理</span>`;
    addChip.addEventListener("click", openAddCurModal);
    chipsWrap.appendChild(addChip);
  }

  renderDualRows();
  renderMultiCurrencyBoard();

  const compSel = $("compareCurrency");
  if (compSel) {
    const prevVal = compSel.value;
    compSel.innerHTML = "";
    state.rules.currencies.forEach((cur) => {
      const opt = document.createElement("option");
      opt.value = cur.code;
      opt.textContent = `${cur.name} (${cur.code})`;
      compSel.appendChild(opt);
    });
    compSel.value = state.rules.currencies.some((c) => c.code === prevVal) ? prevVal : state.selectedCurrency;
    updatePaymentComparison();
  }
}

function initAddCurrencyModal() {
  const boardBtn = $("openAddCurBoardBtn");
  if (boardBtn) boardBtn.addEventListener("click", openAddCurModal);

  $("closeAddCurBtn").addEventListener("click", closeAddCurModal);
  $("addCurModal").addEventListener("click", (e) => {
    if (e.target === $("addCurModal")) closeAddCurModal();
  });

  $("curSearchInput").addEventListener("input", renderAddCurModalContent);
  $("resetCurListBtn").addEventListener("click", resetLocalCurrencies);

  $("addManualIsoBtn").addEventListener("click", () => {
    const iso = ($("manualIsoInput").value || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(iso)) {
      alert("請輸入 3 位英文字母貨幣代碼，例如 VND、NPR、LKR");
      return;
    }
    if (state.ratesFromHKD && !state.ratesFromHKD[iso] && iso !== "HKD") {
      alert(`暫時找不到「${iso}」的匯率數據，請檢查代碼是否正確。`);
      return;
    }
    addCurrencyLocally(iso, iso);
    $("manualIsoInput").value = "";
    selectHomeCurrency(iso);
    closeAddCurModal();
  });
}

function openAddCurModal() {
  $("curSearchInput").value = "";
  renderAddCurModalContent();
  $("addCurModal").classList.add("open");
  $("addCurModal").setAttribute("aria-hidden", "false");
}

function closeAddCurModal() {
  $("addCurModal").classList.remove("open");
  $("addCurModal").setAttribute("aria-hidden", "true");
}

function renderAddCurModalContent() {
  const q = ($("curSearchInput").value || "").trim().toUpperCase();
  const activeCodes = new Set(state.rules.currencies.map((c) => c.code));

  // 1. ALL currently active currencies (one-tap delete locally!)
  const customWrap = $("customAddedList");
  customWrap.innerHTML = "";
  const activeFiltered = state.rules.currencies.filter(
    (c) => !q || c.code.includes(q) || c.name.toUpperCase().includes(q)
  );
  activeFiltered.forEach((c) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cur-catalog-item added";
    btn.innerHTML = `
      <div class="cur-catalog-left">
        ${flagHTML(c.code, true)}
        <div>
          <div class="cur-catalog-name">${c.name}</div>
          <div class="cur-catalog-code">${c.code}</div>
        </div>
      </div>
      <span class="cur-catalog-badge" style="color:#ef4444;">✕ 刪除</span>
    `;
    btn.addEventListener("click", () => removeCurrencyLocally(c.code));
    customWrap.appendChild(btn);
  });

  // 2. Available catalog (any hidden built-in currencies + extra travel currencies not yet active)
  const pool = [...state.baseCurrencies, ...EXTRA_CURRENCY_CATALOG];
  const seen = new Set();
  const available = [];
  for (const c of pool) {
    if (seen.has(c.code) || activeCodes.has(c.code)) continue;
    seen.add(c.code);
    if (!q || c.code.includes(q) || c.name.toUpperCase().includes(q)) {
      available.push(c);
    }
  }

  const grid = $("curCatalogGrid");
  grid.innerHTML = "";
  if (available.length === 0) {
    grid.innerHTML = `<div class="small-muted" style="grid-column:1/-1;padding:6px 2px;">沒有其他符合搜尋的貨幣，可在下方直接輸入 3 位國際代碼。</div>`;
  } else {
    available.forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cur-catalog-item";
      btn.innerHTML = `
        <div class="cur-catalog-left">
          ${flagHTML(c.code, true)}
          <div>
            <div class="cur-catalog-name">${c.name}</div>
            <div class="cur-catalog-code">${c.code}</div>
          </div>
        </div>
        <span class="cur-catalog-badge">＋加入</span>
      `;
      btn.addEventListener("click", () => {
        addCurrencyLocally(c.code, c.name);
      });
      grid.appendChild(btn);
    });
  }
}


// ==================== PWA OFFLINE SERVICE WORKER ====================
function registerOfflineSW() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .then((reg) => {
        console.log("R! Money Offline SW ready:", reg.scope);
      })
      .catch((err) => {
        console.warn("SW register skipped:", err.message);
      });
  });

  window.addEventListener("offline", () => {
    $("fxSyncBadge").textContent = `離線模式 · ${state.fxUpdatedAt}`;
  });
  window.addEventListener("online", () => {
    fetchLiveFX();
  });
}

// ==================== BOOTSTRAP ====================
function renderAllModules() {
  initFXTab();
  initExchangeTab();
  initDepositTab();
  initGoldTab();
  initMilesTab();
  updateKeypadVisibility();
}

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  initTabs();
  initKeypad();
  initSecretConsole();
  initAddCurrencyModal();
  registerOfflineSW();
  $("refreshBtn").addEventListener("click", fetchLiveFX);
  loadAppData();
});
