const URL_PRESETS = {
  proxy: "https://gemprox.vercel.app/api/proxy",
  direct: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
};

const DEFAULTS = {
  enabled: false,
  autoSubmit: false,
  autoNext: false,
  apiUrl: URL_PRESETS.direct,
  model: "gemini-3.5-flash-lite",
  apiKey: "",
  solverStatus: null
};

const wrap = document.getElementById("wrap");
const dot = document.getElementById("dot");
const statusEl = document.getElementById("status");
const solveBtn = document.getElementById("solveNow");
const autoBtn = document.getElementById("autoBtn");
const settingsBtn = document.getElementById("settingsBtn");
const autoSubmitEl = document.getElementById("autoSubmit");
const autoNextEl = document.getElementById("autoNext");
const presetProxyBtn = document.getElementById("presetProxy");
const presetDirectBtn = document.getElementById("presetDirect");
const apiUrlEl = document.getElementById("apiUrl");
const modelEl = document.getElementById("model");
const apiKeyEl = document.getElementById("apiKey");
const eyeBtn = document.getElementById("eyeBtn");
const saveBtn = document.getElementById("save");

let currentEnabled = false;

function setStatus(text, mode = "idle") {
  statusEl.textContent = text;
  statusEl.title = text;
  solveBtn.disabled = mode === "busy";
  if (mode === "busy") dot.className = "dot busy";
  else if (mode === "ok") dot.className = "dot ok";
  else if (mode === "err") dot.className = "dot err";
  else dot.className = currentEnabled ? "dot ok" : "dot";
}

function setAutoState(enabled) {
  currentEnabled = Boolean(enabled);
  autoBtn.classList.toggle("on", currentEnabled);
  autoBtn.textContent = currentEnabled ? "Авто: вкл" : "Авто: выкл";
  if (!solveBtn.disabled) {
    dot.className = currentEnabled ? "dot ok" : "dot";
  }
}

function updatePresetHighlight() {
  const url = apiUrlEl.value.trim();
  presetProxyBtn.classList.toggle("active", url === URL_PRESETS.proxy);
  presetDirectBtn.classList.toggle("active", url === URL_PRESETS.direct);
}

function setSettingsOpen(open) {
  wrap.classList.toggle("settings-open", open);
  settingsBtn.classList.toggle("active", open);
  localStorage.setItem("yu_settings_open", open ? "1" : "0");
}

function saveSettings(msg = "Настройки сохранены", callback = null) {
  const data = {
    enabled: currentEnabled,
    autoSubmit: autoSubmitEl.checked,
    autoNext: autoNextEl.checked,
    apiUrl: apiUrlEl.value.trim() || DEFAULTS.apiUrl,
    model: modelEl.value.trim() || DEFAULTS.model,
    apiKey: apiKeyEl.value.trim()
  };
  chrome.storage.local.set(data, () => {
    updatePresetHighlight();
    if (msg) setStatus(msg, "ok");
    if (callback) callback();
  });
}

chrome.storage.local.get(DEFAULTS, (cfg) => {
  setAutoState(cfg.enabled);
  autoSubmitEl.checked = Boolean(cfg.autoSubmit);
  autoNextEl.checked = Boolean(cfg.autoNext);
  apiUrlEl.value = cfg.apiUrl || DEFAULTS.apiUrl;
  modelEl.value = cfg.model || DEFAULTS.model;
  apiKeyEl.value = cfg.apiKey || "";
  updatePresetHighlight();

  // Если ключ ещё не введён — открываем настройки сразу, иначе помним прошлое состояние
  const savedOpen = localStorage.getItem("yu_settings_open");
  const shouldOpen = !cfg.apiKey || savedOpen === "1";
  setSettingsOpen(shouldOpen);

  if (cfg.solverStatus && Date.now() - cfg.solverStatus.ts < 20000) {
    setStatus(cfg.solverStatus.text, cfg.solverStatus.mode);
  } else {
    setStatus(cfg.enabled ? "Авто-режим активен" : "Готов к работе", "idle");
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.enabled) {
    setAutoState(changes.enabled.newValue);
  }
  if (changes.solverStatus?.newValue) {
    const st = changes.solverStatus.newValue;
    setStatus(st.text, st.mode);
  }
});

settingsBtn.addEventListener("click", () => {
  setSettingsOpen(!wrap.classList.contains("settings-open"));
});

autoBtn.addEventListener("click", () => {
  setAutoState(!currentEnabled);
  saveSettings(currentEnabled ? "Авто-режим включён" : "Авто-режим выключен");
});

autoSubmitEl.addEventListener("change", () => saveSettings("Сохранено"));
autoNextEl.addEventListener("change", () => saveSettings("Сохранено"));
apiUrlEl.addEventListener("input", updatePresetHighlight);

presetProxyBtn.addEventListener("click", () => {
  apiUrlEl.value = URL_PRESETS.proxy;
  saveSettings("Выбран прокси (без VPN)");
});

presetDirectBtn.addEventListener("click", () => {
  apiUrlEl.value = URL_PRESETS.direct;
  saveSettings("Выбран Google API (с VPN)");
});

eyeBtn.addEventListener("click", () => {
  const hidden = apiKeyEl.type === "password";
  apiKeyEl.type = hidden ? "text" : "password";
  eyeBtn.textContent = hidden ? "🙈" : "👁";
});

saveBtn.addEventListener("click", () => saveSettings("Настройки сохранены"));

solveBtn.addEventListener("click", () => {
  saveSettings(null, async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      setStatus("Активная вкладка не найдена", "err");
      return;
    }
    setStatus("Запускаю решение...", "busy");
    chrome.tabs.sendMessage(tab.id, { type: "SOLVE_NOW" }, (resp) => {
      if (chrome.runtime.lastError) {
        setStatus("Открой/обнови страницу ЯУ (F5)", "err");
        return;
      }
      if (!resp?.ok) {
        setStatus("Команда отправлена", "idle");
      }
    });
  });
});