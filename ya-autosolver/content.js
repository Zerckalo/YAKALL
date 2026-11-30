const SITE_CONFIG = {
  buildNote: "Unified build: DOM-селекторы education.yandex.ru (2026-11-25..27) + точный drag",
  problemBlock: ".problem-block",
  kindText: "problem-block_kind_text",
  markerInline: "problem-block_marker-type_inline",
  markerChoice: "problem-block_marker-type_choice",
  markerMacaroni: "problem-block_marker-type_macaroni",
  markerDragImage: "problem-block_marker-type_dragimage",
  markerPolylines: "problem-block_marker-type_polylines",
  inlineField: ".inline-input_type_field",
  inlineSelect: ".inline-input_type_choice .select",
  choiceOption: "label.marker__option",
  macaroniLeft: ".MarkerMacaroni-List_orientation_left label.MarkerMacaroni-ItemOption",
  macaroniRight: ".MarkerMacaroni-List_orientation_right label.MarkerMacaroni-ItemOption",
  macaroniSvg: "svg.MarkerMacaroni-Lines",
  macaroniPin: ".MarkerMacaroni-ItemPin",
  dragWidget: ".marker.marker_type_dragimage",
  dragBg: "img.marker-dragimage__background",
  dragFields: ".marker-dragimage__field",
  dragChoices: "img.marker-dragimage__choice",
  dragInAnswerClass: "marker-dragimage__choice_in-answer",
  dragUserAnswerClass: "marker-dragimage__user-answer",
  dragDisabledClass: "marker-dragimage__choice_disabled",
  polyWidget: ".marker.marker_type_polylines",
  polyBg: "img.marker-polylines__background",
  polyAreas: "rect.marker-polylines__hit-area-rect",
  lessonBar: ".lesson-bar__plate",
  retryBtnSpan: "#problemBar\\.tryOnceAgain",
  availableAttemptBadge: ".attempts-counter__badge_status_available"
};

const DRAG_TUNING = {
  minSteps: 12,
  maxSteps: 28,
  pxPerStep: 18,
  stepDelayMs: 16,
  afterDownMs: 65,
  beforeUpMs: 80,
  afterUpMs: 210,
  matchTolerancePx: 22
};

const CLEAR_DRAG_TUNING = {
  fixedSteps: 6,
  stepDelayMs: 12,
  afterDownMs: 35,
  beforeUpMs: 35,
  afterUpMs: 120
};

const MAX_ERROR_RETRIES = 2;

let lastSolvedSignature = null;
let lastPathname = location.pathname;
let isSolving = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanText(str) {
  return (str || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function parseIndex(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : -1;
  const match = String(val ?? "").match(/\d+/);
  return match ? Number(match[0]) : -1;
}

function getElementCleanText(el) {
  if (!el) return "";
  const clone = el.cloneNode(true);
  clone
    .querySelectorAll(".erd_scroll_detection_container, .A11yHidden, .spoiler__content_closed")
    .forEach((n) => n.remove());
  return cleanText(clone.textContent);
}

function isElementLockedCorrect(el) {
  if (!el) return false;
  if (el.hasAttribute("readonly") || el.hasAttribute("disabled")) return true;
  if (
    el.classList?.contains(SITE_CONFIG.dragDisabledClass) ||
    el.closest(".inline-input_read-only, .inline-input_theme_correct, .marker_readonly, .marker_theme_correct")
  ) {
    return true;
  }
  return false;
}

function getStaticPageSignature(totalWidgets) {
  const staticTexts = Array.from(document.querySelectorAll(`${SITE_CONFIG.problemBlock}.${SITE_CONFIG.kindText}`))
    .map((el) => getElementCleanText(el))
    .filter(Boolean)
    .join(" | ")
    .slice(0, 140);
  return `${location.pathname}::${totalWidgets}::${staticTexts}`;
}

// =========================================================================
// ПЕРЕДАЧА СТАТУСА В POPUP ЧЕРЕЗ CHROME.STORAGE
// =========================================================================
const hudApi = {
  init() {},
  setStatus(text, mode = "idle") {
    chrome.storage.local.set({
      solverStatus: { text, mode, ts: Date.now() }
    });
  }
};

// --- Кнопки нижней панели ---
function findBarButton(keywords) {
  const bar = document.querySelector(SITE_CONFIG.lessonBar);
  if (!bar) return null;
  const buttons = Array.from(bar.querySelectorAll("button, [role='button']"));
  return buttons.find((btn) => {
    const txt = cleanText(btn.innerText).toLowerCase();
    return keywords.some((kw) => txt.includes(kw));
  }) || null;
}

function findSubmitButton() {
  return findBarButton(["ответить"]);
}

function findNextButton() {
  return findBarButton(["дальше", "далее", "продолжить", "следующ"]);
}

function findRetryButton() {
  const bar = document.querySelector(SITE_CONFIG.lessonBar);
  if (!bar) return null;
  const span = bar.querySelector(SITE_CONFIG.retryBtnSpan);
  if (span) return span.closest("button") || span;
  return findBarButton(["ещё раз", "еще раз", "попробовать"]);
}

function getRemainingAttempts() {
  const bar = document.querySelector(SITE_CONFIG.lessonBar);
  if (!bar) return 0;
  return bar.querySelectorAll(SITE_CONFIG.availableAttemptBadge).length;
}

// --- Вспомогательные функции для dragimage ---
function sortVisually(items, getPos) {
  return items.slice().sort((a, b) => {
    const pa = getPos(a);
    const pb = getPos(b);
    if (Math.abs(pa.top - pb.top) > 15) return pa.top - pb.top;
    return pa.left - pb.left;
  });
}

function isChoiceInteractable(el) {
  if (!el || !el.isConnected) return false;
  if (el.classList.contains(SITE_CONFIG.dragDisabledClass)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
    return false;
  }
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4;
}

function getFieldCenter(fieldEl) {
  const r = fieldEl.getBoundingClientRect();
  return {
    x: r.width > 4 ? r.left + r.width / 2 : r.left,
    y: r.height > 4 ? r.top + r.height / 2 : r.top
  };
}

function getSortedDragFields(dragWidget) {
  const wRect = dragWidget.getBoundingClientRect();
  const raw = Array.from(dragWidget.querySelectorAll(SITE_CONFIG.dragFields));
  return sortVisually(raw, (el) => {
    const fc = getFieldCenter(el);
    return { left: fc.x - wRect.left, top: fc.y - wRect.top };
  });
}

function isDragTilePlaced(el, dragWidget = null) {
  if (el.classList.contains(SITE_CONFIG.dragInAnswerClass)) return true;
  if (!el.classList.contains(SITE_CONFIG.dragUserAnswerClass)) return false;

  const widget = dragWidget || el.closest(SITE_CONFIG.dragWidget);
  if (!widget) return true;
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const fields = Array.from(widget.querySelectorAll(SITE_CONFIG.dragFields));
  return fields.some((f) => {
    const fc = getFieldCenter(f);
    return Math.hypot(cx - fc.x, cy - fc.y) <= 28;
  });
}

function getUnlockedPlacedDragTiles(dragWidget) {
  if (isElementLockedCorrect(dragWidget)) return [];
  return Array.from(dragWidget.querySelectorAll(SITE_CONFIG.dragChoices)).filter(
    (el) => isChoiceInteractable(el) && isDragTilePlaced(el, dragWidget)
  );
}

async function ensureWidgetVisible(widget) {
  const r = widget.getBoundingClientRect();
  if (r.top < 20 || r.bottom > window.innerHeight - 20) {
    widget.scrollIntoView({ behavior: "instant", block: "center" });
    await sleep(140);
  }
}

async function waitForTilesSettled(dragWidget, maxMs = 650) {
  const snapshot = () =>
    Array.from(dragWidget.querySelectorAll(SITE_CONFIG.dragChoices))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return `${Math.round(r.left)},${Math.round(r.top)}`;
      })
      .join("|");

  let prev = snapshot();
  let stableCount = 0;
  const started = Date.now();

  while (Date.now() - started < maxMs) {
    await sleep(60);
    const cur = snapshot();
    if (cur === prev) {
      stableCount++;
      if (stableCount >= 2) break;
    } else {
      stableCount = 0;
      prev = cur;
    }
  }
}

function pickSafeClearPoint(dragWidget) {
  const wRect = dragWidget.getBoundingClientRect();
  const fields = Array.from(dragWidget.querySelectorAll(SITE_CONFIG.dragFields)).map(getFieldCenter);
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  const candidates = [
    { x: clamp(wRect.left - 45, 12, window.innerWidth - 12), y: clamp(wRect.top + wRect.height / 2, 12, window.innerHeight - 12) },
    { x: clamp(wRect.left + wRect.width / 2, 12, window.innerWidth - 12), y: clamp(wRect.bottom + 45, 12, window.innerHeight - 12) },
    { x: clamp(wRect.right + 45, 12, window.innerWidth - 12), y: clamp(wRect.top + wRect.height / 2, 12, window.innerHeight - 12) },
    { x: clamp(wRect.left + wRect.width / 2, 12, window.innerWidth - 12), y: clamp(wRect.top - 45, 12, window.innerHeight - 12) },
    { x: clamp(wRect.left + 8, 12, window.innerWidth - 12), y: clamp(wRect.bottom - 8, 12, window.innerHeight - 12) }
  ];

  let best = candidates[0];
  let bestMinDist = -1;
  for (const c of candidates) {
    const minDist = fields.length
      ? Math.min(...fields.map((f) => Math.hypot(c.x - f.x, c.y - f.y)))
      : 999;
    if (minDist > bestMinDist) {
      bestMinDist = minDist;
      best = c;
    }
  }
  return best;
}

async function clearDragUserAnswers(dragWidget) {
  if (isElementLockedCorrect(dragWidget)) return;

  const initialPlaced = getUnlockedPlacedDragTiles(dragWidget);
  if (initialPlaced.length === 0) return;

  await ensureWidgetVisible(dragWidget);
  const failedTiles = new WeakSet();

  for (let pass = 0; pass < 20; pass++) {
    const placedTiles = getUnlockedPlacedDragTiles(dragWidget).filter((el) => !failedTiles.has(el));
    if (placedTiles.length === 0) break;

    const tile = placedTiles[0];
    const r = tile.getBoundingClientRect();
    const sx = r.left + r.width / 2;
    const sy = r.top + r.height / 2;

    const dropPt = pickSafeClearPoint(dragWidget);
    await smoothMouseDrag(sx, sy, dropPt.x, dropPt.y, tile, CLEAR_DRAG_TUNING);

    if (document.contains(tile) && isDragTilePlaced(tile, dragWidget)) {
      const wRect = dragWidget.getBoundingClientRect();
      const r2 = tile.getBoundingClientRect();
      const altX = wRect.left + wRect.width / 2;
      const altY = Math.min(window.innerHeight - 12, wRect.bottom + 60);
      await smoothMouseDrag(r2.left + r2.width / 2, r2.top + r2.height / 2, altX, altY, tile, CLEAR_DRAG_TUNING);

      if (document.contains(tile) && isDragTilePlaced(tile, dragWidget)) {
        failedTiles.add(tile);
      }
    }
  }

  await waitForTilesSettled(dragWidget);
}

function getUniqueTrayChoices(dragWidget) {
  const wRect = dragWidget.getBoundingClientRect();
  const allTray = Array.from(dragWidget.querySelectorAll(SITE_CONFIG.dragChoices)).filter(
    (el) => isChoiceInteractable(el) && !isDragTilePlaced(el, dragWidget)
  );

  const stacks = [];
  for (const el of allTray) {
    const r = el.getBoundingClientRect();
    const left = r.left - wRect.left;
    const top = r.top - wRect.top;
    const src = el.getAttribute("src") || "";

    const existing = stacks.find(
      (s) => Math.hypot(s.left - left, s.top - top) < 10 && (!src || s.src === src)
    );
    if (existing) {
      existing.el = el;
      existing.width = r.width;
      existing.height = r.height;
      existing.count += 1;
    } else {
      stacks.push({ el, left, top, width: r.width, height: r.height, src, count: 1 });
    }
  }

  return sortVisually(stacks, (s) => s);
}

// --- Растеризация картинок, dragimage и polylines в JPEG через <canvas> ---
function waitForImage(img) {
  if (img.complete && img.naturalWidth > 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 3000);
    img.addEventListener("load", () => { clearTimeout(timer); resolve(true); }, { once: true });
    img.addEventListener("error", () => { clearTimeout(timer); resolve(false); }, { once: true });
  });
}

async function rasterizeImgToDataUrl(img) {
  if (img.closest(".spoiler__content_closed")) return null;
  await waitForImage(img);
  const rect = img.getBoundingClientRect();
  const w = Math.round(rect.width || img.naturalWidth || 0);
  const h = Math.round(rect.height || img.naturalHeight || 0);
  if (w < 10 || h < 10) return null;

  const scale = Math.min(2, 1200 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);

  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);

  try {
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.9);
  } catch (err) {
    console.warn("[YU-AutoSolver] Не удалось растеризовать изображение (CORS):", img.src, err);
    return null;
  }
}

async function renderDragWidgetToDataUrl(dragWidget, fields, trayItems) {
  const bgImg = dragWidget.querySelector(SITE_CONFIG.dragBg);
  if (bgImg) await waitForImage(bgImg);
  for (const item of trayItems) await waitForImage(item.el);

  const wRect = dragWidget.getBoundingClientRect();
  const w = Math.round(wRect.width);
  const h = Math.round(wRect.height);
  if (w < 20 || h < 20) return null;

  const pad = 28;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = (w + pad * 2) * scale;
  canvas.height = (h + pad * 2) * scale;

  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(pad, pad);

  const drawBadge = (x, y, label, bg) => {
    ctx.font = "bold 10px monospace";
    const tw = ctx.measureText(label).width + 6;
    const th = 12;
    const bx = Math.max(-pad + 2, Math.min(w + pad - tw - 2, x));
    const by = Math.max(-pad + 2, Math.min(h + pad - th - 2, y));

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(bx - 1, by - 1, tw + 2, th + 2);
    ctx.fillStyle = bg;
    ctx.fillRect(bx, by, tw, th);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(label, bx + 3, by + 9);
  };

  try {
    if (bgImg) {
      ctx.drawImage(bgImg, 0, 0, w, h);
    }

    const sampleChoiceRect = trayItems[0]?.el.getBoundingClientRect();
    const slotW = sampleChoiceRect ? sampleChoiceRect.width : 36;
    const slotH = sampleChoiceRect ? sampleChoiceRect.height : 56;

    trayItems.forEach((item) => {
      const r = item.el.getBoundingClientRect();
      ctx.drawImage(item.el, item.left, item.top, r.width, r.height);
    });

    fields.forEach((f, idx) => {
      const fc = getFieldCenter(f);
      const cx = fc.x - wRect.left;
      const cy = fc.y - wRect.top;
      const x = cx - slotW / 2;
      const y = cy - slotH / 2;

      ctx.save();
      ctx.strokeStyle = "rgba(211, 47, 47, 0.9)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(x, y, slotW, slotH);
      ctx.restore();

      drawBadge(x + 1, y + 1, `F${idx}`, "#c62828");
    });

    trayItems.forEach((item, idx) => {
      drawBadge(item.left + 1, item.top + 1, `C${idx}`, "#1565c0");
    });

    return canvas.toDataURL("image/jpeg", 0.92);
  } catch (err) {
    console.warn("[YU-AutoSolver] Canvas fallback для dragimage:", err);
    return captureDragWidgetFallback(dragWidget, fields, trayItems);
  }
}

async function captureDragWidgetFallback(dragWidget, fields, trayItems) {
  await ensureWidgetVisible(dragWidget);

  const wRect = dragWidget.getBoundingClientRect();
  const sampleChoiceRect = trayItems[0]?.el.getBoundingClientRect();
  const slotW = sampleChoiceRect ? sampleChoiceRect.width : 36;
  const slotH = sampleChoiceRect ? sampleChoiceRect.height : 56;

  const layer = document.createElement("div");
  layer.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:9999;";

  const addBadge = (left, top, text, bg) => {
    const b = document.createElement("div");
    b.textContent = text;
    b.style.cssText =
      `position:absolute;left:${left}px;top:${top}px;` +
      `background:${bg};color:#fff;font:bold 10px monospace;padding:1px 3px;border-radius:2px;line-height:1;box-shadow:0 0 0 1px #fff;`;
    layer.appendChild(b);
  };

  fields.forEach((el, i) => {
    const fc = getFieldCenter(el);
    const x = fc.x - wRect.left - slotW / 2;
    const y = fc.y - wRect.top - slotH / 2;
    const box = document.createElement("div");
    box.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${slotW}px;height:${slotH}px;border:1.5px dashed #d32f2f;box-sizing:border-box;`;
    layer.appendChild(box);
    addBadge(x + 1, y + 1, `F${i}`, "#c62828");
  });

  trayItems.forEach((item, i) => {
    addBadge(item.left + 1, item.top + 1, `C${i}`, "#1565c0");
  });

  dragWidget.appendChild(layer);
  await sleep(80);
  try {
    const resp = await chrome.runtime.sendMessage({ type: "CAPTURE_TAB" });
    return resp?.ok ? resp.dataUrl : null;
  } finally {
    layer.remove();
  }
}

async function renderPolyWidgetToDataUrl(polyWidget, areas) {
  const bgImg = polyWidget.querySelector(SITE_CONFIG.polyBg);
  if (bgImg) await waitForImage(bgImg);

  const wRect = polyWidget.getBoundingClientRect();
  const w = Math.round(wRect.width || bgImg?.naturalWidth || 724);
  const h = Math.round(wRect.height || bgImg?.naturalHeight || 272);
  if (w < 20 || h < 20) return null;

  const scale = Math.min(2, 1200 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);

  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);

  try {
    if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
      ctx.drawImage(bgImg, 0, 0, w, h);
    }

    areas.forEach((a, idx) => {
      const r = a.el.getBoundingClientRect();
      const x = r.left - wRect.left;
      const y = r.top - wRect.top;
      const rw = r.width;
      const rh = r.height;

      ctx.save();
      ctx.strokeStyle = "#d32f2f";
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, rw, rh);

      const label = `P${idx}`;
      ctx.font = "bold 11px monospace";
      const tw = ctx.measureText(label).width + 6;
      const bx = x;
      const by = Math.max(0, y - 13);

      ctx.fillStyle = "#c62828";
      ctx.fillRect(bx, by, tw, 13);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, bx + 3, by + 10);
      ctx.restore();
    });

    return canvas.toDataURL("image/jpeg", 0.92);
  } catch (err) {
    console.warn("[YU-AutoSolver] Не удалось отрисовать polylines на canvas:", err);
    return null;
  }
}

// --- Сбор всей страницы в единую структуру ---
function serializeInlineNode(node, ctx) {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent.replace(/\u00a0/g, " ");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";

  if (
    node.classList.contains("A11yHidden") ||
    node.classList.contains("erd_scroll_detection_container") ||
    node.classList.contains("spoiler__content_closed")
  ) {
    return "";
  }

  if (node.matches(SITE_CONFIG.inlineField)) {
    const input = node.querySelector("input, textarea");
    if (input) {
      const id = ctx.inputs.length;
      const locked = isElementLockedCorrect(input);
      const currentVal = input.value || "";
      const isIncorrectBlock = Boolean(node.closest(".marker_theme_incorrect, .inline-input_theme_incorrect"));
      ctx.inputs.push({ el: input, locked, currentVal });

      if (locked) {
        return `[IN_${id} = "${currentVal}" (УЖЕ ВЕРНО И ЗАБЛОКИРОВАНО, НЕ МЕНЯТЬ)]`;
      }
      const maxLen = input.getAttribute("maxlength");
      const maxStr = maxLen ? ` max=${maxLen}` : "";
      let errStr = "";
      if (ctx.isRetry && currentVal) {
        errStr = ` (БЫЛО ВВЕДЕНО: "${currentVal}" — ОШИБКА, ИСПРАВЬ)`;
      } else if (ctx.isRetry || isIncorrectBlock) {
        errStr = ` (БЛОК БЫЛ НЕВЕРНЫМ — ЗАПОЛНИ ЗАНОВО ВНИМАТЕЛЬНО)`;
      }
      return `[IN_${id}${maxStr}${errStr}]`;
    }
    return "";
  }

  if (node.classList.contains("inline-input_type_choice")) {
    const selectEl = node.querySelector(".select");
    if (selectEl) {
      const options = Array.from(selectEl.querySelectorAll("ol.A11yHidden li[role='option']"))
        .map((li) => cleanText(li.textContent));
      const locked = isElementLockedCorrect(selectEl);
      const selectedText = cleanText(selectEl.querySelector(".selected")?.innerText);
      const id = ctx.selects.length;
      ctx.selects.push({ el: selectEl, options, locked });

      if (locked) {
        return `[SEL_${id} = "${selectedText}" (УЖЕ ВЕРНО И ЗАБЛОКИРОВАНО)]`;
      }
      const optsStr = options.map((t, i) => `${i}="${t}"`).join(" | ");
      const errStr = (ctx.isRetry && selectedText && selectedText !== "?")
        ? ` (БЫЛО ВЫБРАНО: "${selectedText}" — ОШИБКА, ИСПРАВЬ)`
        : "";
      return `[SEL_${id}: ${optsStr}${errStr}]`;
    }
    return "";
  }

  if (node.tagName === "TABLE") {
    const rows = Array.from(node.querySelectorAll("tr"));
    const lines = rows
      .map((tr) => {
        const cells = Array.from(tr.children).map((td) => cleanText(serializeChildren(td, ctx)));
        return cells.some(Boolean) ? cells.join(" | ") : "";
      })
      .filter(Boolean);
    return "\n" + lines.join("\n") + "\n";
  }

  if (node.tagName === "IMG") {
    const imgIdx = ctx.pendingImages.length;
    ctx.pendingImages.push({ label: `IMG_${imgIdx}`, el: node });
    return ` [IMG_${imgIdx}] `;
  }

  if (node.tagName === "BR") return "\n";

  const text = serializeChildren(node, ctx);
  if (node.tagName === "P" || node.classList.contains("paragraph") || node.tagName === "LI") {
    return text + "\n";
  }
  return text;
}

function serializeChildren(el, ctx) {
  return Array.from(el.childNodes).map((ch) => serializeInlineNode(ch, ctx)).join("");
}

async function parseTaskPage(isRetry = false, prepareCleanBoard = false) {
  const blocks = Array.from(document.querySelectorAll(SITE_CONFIG.problemBlock));
  const ctx = {
    isRetry,
    inputs: [],
    selects: [],
    choices: [],
    macaroni: [],
    drags: [],
    polylines: [],
    pendingImages: [],
    images: [],
    promptLines: []
  };

  for (const block of blocks) {
    if (block.classList.contains(SITE_CONFIG.kindText)) {
      const txt = getElementCleanText(block);
      if (txt) ctx.promptLines.push(txt);

      const imgs = Array.from(block.querySelectorAll("img")).filter(
        (img) => !img.closest(".spoiler__content_closed")
      );
      for (const img of imgs) {
        const imgIdx = ctx.pendingImages.length;
        ctx.pendingImages.push({ label: `IMG_${imgIdx}`, el: img });
        ctx.promptLines.push(`[IMG_${imgIdx}]`);
      }
      continue;
    }

    if (block.classList.contains(SITE_CONFIG.markerInline)) {
      const serialized = serializeChildren(block, ctx)
        .split("\n")
        .map((line) => line.replace(/[ \t]+/g, " ").trim())
        .filter(Boolean)
        .join("\n");
      if (serialized) ctx.promptLines.push(serialized);
      continue;
    }

    if (block.classList.contains(SITE_CONFIG.markerChoice)) {
      const options = Array.from(block.querySelectorAll(SITE_CONFIG.choiceOption));
      if (options.length === 0) continue;

      const locked = isElementLockedCorrect(block.querySelector(".marker") || block);
      const isMulti = Boolean(block.querySelector('input[type="checkbox"]'));
      const id = ctx.choices.length;
      ctx.choices.push({ options, isMulti, locked });

      if (locked) {
        ctx.promptLines.push(`[CHOICE_${id}] (УЖЕ ВЕРНО И ЗАБЛОКИРОВАНО, НЕ МЕНЯТЬ)`);
        continue;
      }

      const lines = [`[CHOICE_${id}] (${isMulti ? "можно выбрать несколько вариантов" : "выбери один вариант"}):`];
      options.forEach((opt, i) => {
        const optText = getElementCleanText(opt);
        const optImg = opt.querySelector("img");
        if (optImg) {
          const imgIdx = ctx.pendingImages.length;
          ctx.pendingImages.push({ label: `IMG_${imgIdx}`, el: optImg });
          lines.push(`  ${i}: ${optText} [IMG_${imgIdx}]`);
        } else {
          lines.push(`  ${i}: ${optText}`);
        }
      });
      ctx.promptLines.push(lines.join("\n"));
      continue;
    }

    if (block.classList.contains(SITE_CONFIG.markerMacaroni)) {
      const left = Array.from(block.querySelectorAll(SITE_CONFIG.macaroniLeft));
      const right = Array.from(block.querySelectorAll(SITE_CONFIG.macaroniRight));
      if (left.length === 0 || right.length === 0) continue;

      const locked = isElementLockedCorrect(block.querySelector(".marker") || block);
      const id = ctx.macaroni.length;
      ctx.macaroni.push({ root: block, left, right, locked });

      if (locked) {
        ctx.promptLines.push(`[MAC_${id}] (УЖЕ ВЕРНО И ЗАБЛОКИРОВАНО, НЕ МЕНЯТЬ)`);
        continue;
      }

      const lines = [`[MAC_${id}] Установи соответствие [левый_индекс, правый_индекс]:`];
      lines.push("  Левый столбец:");
      left.forEach((el, i) => lines.push(`    ${i}: ${getElementCleanText(el)}`));
      lines.push("  Правый столбец:");
      right.forEach((el, i) => lines.push(`    ${i}: ${getElementCleanText(el)}`));
      ctx.promptLines.push(lines.join("\n"));
      continue;
    }

    if (block.classList.contains(SITE_CONFIG.markerDragImage)) {
      const dragWidget = block.querySelector(SITE_CONFIG.dragWidget);
      if (!dragWidget) continue;

      const fields = getSortedDragFields(dragWidget);
      if (fields.length === 0) continue;

      const locked = isElementLockedCorrect(dragWidget);
      const id = ctx.drags.length;

      if (locked) {
        ctx.drags.push({ widget: dragWidget, fields, choiceOrigins: [], locked: true });
        ctx.promptLines.push(`[DRAG_${id}] (УЖЕ ВЕРНО И ЗАБЛОКИРОВАНО, НЕ МЕНЯТЬ)`);
        continue;
      }

      if (prepareCleanBoard) {
        await clearDragUserAnswers(dragWidget);
      }

      const trayItems = getUniqueTrayChoices(dragWidget);
      const choiceOrigins = trayItems.map((u) => ({
        el: u.el,
        src: u.src,
        left: u.left,
        top: u.top,
        width: u.width,
        height: u.height,
        count: u.count
      }));
      ctx.drags.push({ widget: dragWidget, fields, choiceOrigins, locked: false });

      if (trayItems.length === 0) {
        ctx.promptLines.push(`[DRAG_${id}] (нет доступных плиток в лотке)`);
        continue;
      }

      const dataUrl = await renderDragWidgetToDataUrl(dragWidget, fields, trayItems);
      if (dataUrl) {
        ctx.images.push({ label: `DRAG_${id}`, dataUrl });
      }
      const stackInfo = trayItems
        .map((u, idx) => (u.count > 1 ? `C${idx} (стопка x${u.count})` : `C${idx}`))
        .join(", ");
      ctx.promptLines.push(
        `[DRAG_${id}] Визуальное перетаскивание (смотри изображение DRAG_${id}; красные слоты F0..F${fields.length - 1}, синие плитки: ${stackInfo}; плитки из стопки можно использовать несколько раз).`
      );
      continue;
    }

    if (block.classList.contains(SITE_CONFIG.markerPolylines)) {
      const polyWidget = block.querySelector(SITE_CONFIG.polyWidget) || block.querySelector(".marker-polylines");
      if (!polyWidget) continue;

      const locked = isElementLockedCorrect(polyWidget);
      const areaEls = Array.from(polyWidget.querySelectorAll(SITE_CONFIG.polyAreas));
      if (areaEls.length === 0) continue;

      const areas = areaEls.map((el, idx) => {
        const x = Math.round(parseFloat(el.getAttribute("x") || "0"));
        const y = Math.round(parseFloat(el.getAttribute("y") || "0"));
        return {
          idx,
          areaId: el.getAttribute("data-area-id") || `area_${idx}`,
          x,
          y,
          el
        };
      });

      const id = ctx.polylines.length;
      ctx.polylines.push({ widget: polyWidget, areas, locked });

      if (locked) {
        ctx.promptLines.push(`[POLY_${id}] (УЖЕ ВЕРНО И ЗАБЛОКИРОВАНО, НЕ МЕНЯТЬ)`);
        continue;
      }

      const dataUrl = await renderPolyWidgetToDataUrl(polyWidget, areas);
      if (dataUrl) {
        ctx.images.push({ label: `POLY_${id}`, dataUrl });
      }

      const pointsDesc = areas.map((a) => `P${a.idx}(x:${a.x}%,y:${a.y}%)`).join(", ");
      ctx.promptLines.push(
        `[POLY_${id}] Соедини точки линиями (смотри изображение POLY_${id}; точки P0..P${areas.length - 1}: ${pointsDesc}). Верни массив пар индексов [[a, b], ...], где a и b — числа от 0 до ${areas.length - 1}.`
      );
    }
  }

  for (const item of ctx.pendingImages) {
    const dataUrl = await rasterizeImgToDataUrl(item.el);
    if (dataUrl) {
      ctx.images.push({ label: item.label, dataUrl });
    }
  }

  const totalWidgets =
    ctx.inputs.length +
    ctx.selects.length +
    ctx.choices.length +
    ctx.macaroni.length +
    ctx.drags.length +
    ctx.polylines.length;

  return {
    ...ctx,
    totalWidgets,
    promptText: ctx.promptLines.join("\n\n")
  };
}

// --- Применение ответов к DOM ---
function setReactInputValue(el, value) {
  el.scrollIntoView({ behavior: "instant", block: "center" });
  el.focus();
  const proto = el.tagName === "TEXTAREA"
    ? window.HTMLTextAreaElement.prototype
    : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
}

function dispatchFullClick(el) {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const opts = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX: x,
    clientY: y,
    button: 0,
    which: 1
  };
  if (typeof PointerEvent !== "undefined") {
    el.dispatchEvent(new PointerEvent("pointerdown", { ...opts, pointerId: 1, pointerType: "mouse", isPrimary: true, buttons: 1 }));
    el.dispatchEvent(new PointerEvent("pointerup", { ...opts, pointerId: 1, pointerType: "mouse", isPrimary: true, buttons: 0 }));
  }
  el.dispatchEvent(new MouseEvent("mousedown", { ...opts, buttons: 1 }));
  el.dispatchEvent(new MouseEvent("mouseup", { ...opts, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("click", { ...opts, buttons: 0 }));
}

async function fillInlineSelect(selectItem, optionIndex) {
  if (selectItem.locked) return;
  const { el, options } = selectItem;
  const targetText = options[optionIndex];
  if (targetText === undefined) return;

  el.scrollIntoView({ behavior: "instant", block: "center" });
  await sleep(100);

  const control = el.querySelector(".select__control") || el;
  const controlRect = control.getBoundingClientRect();
  dispatchFullClick(control);
  await sleep(200);

  const candidates = Array.from(document.body.querySelectorAll("li, [role='option'], div, span"))
    .filter((node) => {
      if (node.closest(".A11yHidden") || node.closest(".select__control")) return false;
      const r = node.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.height > 90) return false;
      return cleanText(node.innerText) === targetText;
    });

  if (candidates.length > 0) {
    candidates.sort((a, b) => {
      if (a.contains(b)) return 1;
      if (b.contains(a)) return -1;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return Math.hypot(ra.left - controlRect.left, ra.top - controlRect.bottom) -
             Math.hypot(rb.left - controlRect.left, rb.top - controlRect.bottom);
    });
    dispatchFullClick(candidates[0]);
    await sleep(150);
  }

  const selectedText = cleanText(el.querySelector(".selected")?.innerText);
  if (selectedText !== targetText) {
    const focusTarget = el.querySelector(".select__input") || control;
    focusTarget.focus();
    if (!el.classList.contains("select_opened")) {
      dispatchFullClick(control);
      await sleep(150);
    }
    for (let i = 0; i <= optionIndex; i++) {
      focusTarget.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", keyCode: 40, bubbles: true }));
      await sleep(40);
    }
    focusTarget.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
    await sleep(150);
  }
}

async function fillChoiceBlock(choiceItem, indices) {
  if (choiceItem.locked) return;
  const arr = (Array.isArray(indices) ? indices : [indices]).map(parseIndex).filter((i) => i >= 0);

  if (choiceItem.isMulti) {
    for (let i = 0; i < choiceItem.options.length; i++) {
      const label = choiceItem.options[i];
      if (!arr.includes(i) && label.getAttribute("aria-checked") === "true" && !isElementLockedCorrect(label)) {
        label.scrollIntoView({ behavior: "instant", block: "center" });
        await sleep(60);
        label.click();
        await sleep(100);
      }
    }
  }

  for (const idx of arr) {
    const label = choiceItem.options[idx];
    if (!label || isElementLockedCorrect(label)) continue;
    label.scrollIntoView({ behavior: "instant", block: "center" });
    await sleep(80);
    if (label.getAttribute("aria-checked") !== "true") {
      label.click();
      await sleep(120);
    }
  }
}

// --- Адаптивное плавное перетаскивание ---
async function smoothMouseDrag(sx, sy, tx, ty, startEl, tuning = DRAG_TUNING, slowMode = false) {
  const makeMouse = (type, x, y, buttons) =>
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: Math.round(x),
      screenY: Math.round(y),
      button: 0,
      buttons,
      which: buttons ? 1 : 0
    });

  const makePointer = (type, x, y, buttons) => {
    if (typeof PointerEvent === "undefined") return null;
    return new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: Math.round(x),
      screenY: Math.round(y),
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      width: 1,
      height: 1,
      pressure: buttons ? 0.5 : 0,
      button: 0,
      buttons
    });
  };

  const dispatchPair = (target, pointerType, mouseType, x, y, buttons) => {
    const p = makePointer(pointerType, x, y, buttons);
    if (p) target.dispatchEvent(p);
    target.dispatchEvent(makeMouse(mouseType, x, y, buttons));
  };

  const stepDelay = slowMode ? tuning.stepDelayMs * 1.5 : tuning.stepDelayMs;
  const dist = Math.hypot(tx - sx, ty - sy);
  const steps = tuning.fixedSteps
    ? tuning.fixedSteps
    : Math.max(tuning.minSteps, Math.min(tuning.maxSteps, Math.ceil(dist / tuning.pxPerStep)));

  dispatchPair(startEl, "pointerdown", "mousedown", sx, sy, 1);
  await sleep(tuning.afterDownMs);

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const ease = t * t * (3 - 2 * t);
    const x = sx + (tx - sx) * ease;
    const y = sy + (ty - sy) * ease;
    const moveTarget = startEl.isConnected ? startEl : document;
    dispatchPair(moveTarget, "pointermove", "mousemove", x, y, 1);
    await sleep(stepDelay);
  }

  const endMoveTarget = startEl.isConnected ? startEl : document;
  dispatchPair(endMoveTarget, "pointermove", "mousemove", tx, ty, 1);
  await sleep(tuning.beforeUpMs);

  const upTarget = document.elementFromPoint(tx, ty) || (startEl.isConnected ? startEl : document);
  dispatchPair(upTarget, "pointerup", "mouseup", tx, ty, 0);
  await sleep(tuning.afterUpMs);
}

async function fillMacaroniBlock(macItem, pairs) {
  if (macItem.locked) return;
  const { root, left, right } = macItem;
  root.scrollIntoView({ behavior: "instant", block: "center" });
  await sleep(150);

  const svg = root.querySelector(SITE_CONFIG.macaroniSvg);
  const countLines = () => (svg ? svg.querySelectorAll("path, line, polyline").length : 0);

  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const lEl = left[parseIndex(pair[0])];
    const rEl = right[parseIndex(pair[1])];
    if (!lEl || !rEl) continue;

    if (lEl.classList.contains("Option_status_checked") || lEl.classList.contains("Option_status_correct")) {
      continue;
    }

    const lTarget = lEl.querySelector(SITE_CONFIG.macaroniPin) || lEl.querySelector(".Option-Label") || lEl;
    const rTarget = rEl.querySelector(SITE_CONFIG.macaroniPin) || rEl.querySelector(".Option-Label") || rEl;

    const before = countLines();

    dispatchFullClick(lTarget);
    await sleep(160);
    dispatchFullClick(rTarget);
    await sleep(220);

    if (svg && countLines() === before) {
      const lr = lTarget.getBoundingClientRect();
      const rr = rTarget.getBoundingClientRect();
      await smoothMouseDrag(
        lr.left + lr.width / 2,
        lr.top + lr.height / 2,
        rr.left + rr.width / 2,
        rr.top + rr.height / 2,
        lTarget
      );
      await sleep(150);
    }
  }
}

async function fillPolylinesWidget(polyItem, pairs) {
  if (polyItem.locked) return;
  const { widget, areas } = polyItem;
  if (!Array.isArray(pairs) || pairs.length === 0) return;

  await ensureWidgetVisible(widget);

  const drawSvg = Array.from(widget.querySelectorAll("svg.marker-polylines__svg")).find(
    (s) =>
      !s.classList.contains("marker-polylines__hit-areas") &&
      !s.classList.contains("marker-polylines__predefined-pins-visual")
  );
  const countShapes = () => (drawSvg ? drawSvg.querySelectorAll("path, line, polyline, circle").length : 0);

  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const idxA = parseIndex(pair[0]);
    const idxB = parseIndex(pair[1]);
    const areaA = areas[idxA];
    const areaB = areas[idxB];
    if (!areaA || !areaB || idxA === idxB) continue;

    await ensureWidgetVisible(widget);

    const rA = areaA.el.getBoundingClientRect();
    const rB = areaB.el.getBoundingClientRect();
    const x1 = rA.left + rA.width / 2;
    const y1 = rA.top + rA.height / 2;
    const x2 = rB.left + rB.width / 2;
    const y2 = rB.top + rB.height / 2;

    const before = countShapes();

    await smoothMouseDrag(x1, y1, x2, y2, areaA.el);
    await sleep(120);

    if (!drawSvg || countShapes() <= before) {
      dispatchFullClick(areaA.el);
      await sleep(140);
      dispatchFullClick(areaB.el);
      await sleep(160);
    }
  }
}

// --- Точный поиск, расстановка и доводка плиток dragimage ---
function findFreshChoiceAt(dragWidget, relOrigin) {
  const wRect = dragWidget.getBoundingClientRect();
  const freeChoices = Array.from(dragWidget.querySelectorAll(SITE_CONFIG.dragChoices)).filter(
    (el) => isChoiceInteractable(el) && !isDragTilePlaced(el, dragWidget)
  );

  if (freeChoices.length === 0) return null;

  const withMetrics = freeChoices.map((el, domOrder) => {
    const r = el.getBoundingClientRect();
    const dist = Math.hypot((r.left - wRect.left) - relOrigin.left, (r.top - wRect.top) - relOrigin.top);
    const sameSrc = Boolean(relOrigin.src) && el.getAttribute("src") === relOrigin.src;
    return { el, domOrder, dist, sameSrc };
  });

  const exactStack = withMetrics.filter((x) => x.sameSrc && x.dist < 45);
  if (exactStack.length > 0) {
    exactStack.sort((a, b) => b.domOrder - a.domOrder);
    return exactStack[0].el;
  }

  const bySrc = withMetrics.filter((x) => x.sameSrc);
  if (bySrc.length > 0) {
    bySrc.sort((a, b) => b.domOrder - a.domOrder);
    return bySrc[0].el;
  }

  const byDist = withMetrics.filter((x) => x.dist < 45);
  if (byDist.length > 0) {
    byDist.sort((a, b) => (Math.abs(a.dist - b.dist) < 8 ? b.domOrder - a.domOrder : a.dist - b.dist));
    return byDist[0].el;
  }

  return null;
}

function findTileAtField(dragWidget, fields, targetFieldIdx) {
  const dst = fields[targetFieldIdx];
  if (!dst) return null;

  const fc = getFieldCenter(dst);
  const placed = Array.from(dragWidget.querySelectorAll(SITE_CONFIG.dragChoices)).filter(
    (el) => isChoiceInteractable(el) && isDragTilePlaced(el, dragWidget)
  );

  for (const el of placed) {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const distToTarget = Math.hypot(cx - fc.x, cy - fc.y);

    if (distToTarget > DRAG_TUNING.matchTolerancePx) continue;

    let closerToOther = false;
    for (let i = 0; i < fields.length; i++) {
      if (i === targetFieldIdx) continue;
      const otherFc = getFieldCenter(fields[i]);
      if (Math.hypot(cx - otherFc.x, cy - otherFc.y) + 4 < distToTarget) {
        closerToOther = true;
        break;
      }
    }

    if (!closerToOther) return el;
  }
  return null;
}

async function fillDragWidget(dragItem, moves) {
  if (dragItem.locked || isElementLockedCorrect(dragItem.widget)) return;
  const { widget, fields, choiceOrigins } = dragItem;
  if (!Array.isArray(moves) || moves.length === 0) return;

  await ensureWidgetVisible(widget);

  if (getUnlockedPlacedDragTiles(widget).length > 0) {
    await clearDragUserAnswers(widget);
  }

  const dedupedByField = new Map();
  for (const m of moves) {
    const choiceIdx = parseIndex(m?.choice);
    const fieldIdx = parseIndex(m?.field);
    if (choiceIdx >= 0 && fieldIdx >= 0) {
      dedupedByField.set(fieldIdx, { choiceIdx, fieldIdx });
    }
  }

  for (const { choiceIdx, fieldIdx } of dedupedByField.values()) {
    const relOrigin = choiceOrigins[choiceIdx];
    const dst = fields[fieldIdx];
    if (!relOrigin || !dst) continue;

    for (let attempt = 1; attempt <= 3; attempt++) {
      await ensureWidgetVisible(widget);

      const beforePlaced = new Set(getUnlockedPlacedDragTiles(widget));
      const freshSrc = findFreshChoiceAt(widget, relOrigin);
      if (!freshSrc) {
        console.warn("[YU-AutoSolver] Не найдена плитка C" + choiceIdx);
        break;
      }

      const r1 = freshSrc.getBoundingClientRect();
      const fc = getFieldCenter(dst);
      const sx = r1.left + r1.width / 2;
      const sy = r1.top + r1.height / 2;
      const tx = attempt === 1 ? fc.x : fc.x + 1;
      const ty = attempt === 1 ? fc.y : fc.y + 1;

      await smoothMouseDrag(sx, sy, tx, ty, freshSrc, DRAG_TUNING, attempt >= 2);

      if (findTileAtField(widget, fields, fieldIdx)) {
        break;
      }

      const afterPlaced = getUnlockedPlacedDragTiles(widget);
      const movedTile =
        (isDragTilePlaced(freshSrc, widget) && freshSrc) ||
        afterPlaced.find((el) => !beforePlaced.has(el));

      if (movedTile) {
        const mr = movedTile.getBoundingClientRect();
        const curCx = mr.left + mr.width / 2;
        const curCy = mr.top + mr.height / 2;
        const freshFc = getFieldCenter(dst);
        const shiftDist = Math.hypot(freshFc.x - curCx, freshFc.y - curCy);

        if (shiftDist > 5 && shiftDist < 160) {
          await smoothMouseDrag(curCx, curCy, freshFc.x, freshFc.y, movedTile, DRAG_TUNING, true);
          if (findTileAtField(widget, fields, fieldIdx)) {
            break;
          }
        }
      }

      console.warn(`[YU-AutoSolver] Плитка C${choiceIdx} -> F${fieldIdx} не встала точно, повтор (${attempt}/3)`);
      await sleep(140);
    }
  }
}

async function applyAnswers(parsed, ans) {
  if (ans.inputs && typeof ans.inputs === "object") {
    for (const [k, val] of Object.entries(ans.inputs)) {
      const item = parsed.inputs[parseIndex(k)];
      if (item && !item.locked) {
        setReactInputValue(item.el, String(val));
        await sleep(80);
      }
    }
  }

  if (ans.selects && typeof ans.selects === "object") {
    for (const [k, optIdx] of Object.entries(ans.selects)) {
      const item = parsed.selects[parseIndex(k)];
      if (item && !item.locked) {
        await fillInlineSelect(item, parseIndex(optIdx));
      }
    }
  }

  if (ans.choices && typeof ans.choices === "object") {
    for (const [k, indices] of Object.entries(ans.choices)) {
      const item = parsed.choices[parseIndex(k)];
      if (item && !item.locked) {
        await fillChoiceBlock(item, indices);
      }
    }
  }

  if (ans.macaroni && typeof ans.macaroni === "object") {
    for (const [k, pairs] of Object.entries(ans.macaroni)) {
      const item = parsed.macaroni[parseIndex(k)];
      if (item && !item.locked && Array.isArray(pairs)) {
        await fillMacaroniBlock(item, pairs);
      }
    }
  }

  if (ans.drags && typeof ans.drags === "object") {
    for (const [k, moves] of Object.entries(ans.drags)) {
      const item = parsed.drags[parseIndex(k)];
      if (item && !item.locked && Array.isArray(moves)) {
        await fillDragWidget(item, moves);
      }
    }
  }

  if (ans.polylines && typeof ans.polylines === "object") {
    for (const [k, pairs] of Object.entries(ans.polylines)) {
      const item = parsed.polylines[parseIndex(k)];
      if (item && !item.locked && Array.isArray(pairs)) {
        await fillPolylinesWidget(item, pairs);
      }
    }
  }
}

async function waitForSubmitResult() {
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    const retryBtn = findRetryButton();
    if (retryBtn && !retryBtn.disabled) {
      return { status: "retry", btn: retryBtn };
    }
    const nextBtn = findNextButton();
    if (nextBtn && !nextBtn.disabled) {
      return { status: "next", btn: nextBtn };
    }
  }
  return { status: "unknown", btn: null };
}

// --- Главный цикл с работой над ошибками ---
async function trySolveCurrentTask(force = false) {
  if (isSolving) return;
  isSolving = true;

  try {
    if (location.pathname !== lastPathname) {
      lastPathname = location.pathname;
      lastSolvedSignature = null;
    }

    const { enabled, autoSubmit, autoNext } = await chrome.storage.local.get({
      enabled: false,
      autoSubmit: false,
      autoNext: false
    });
    if (!enabled && !force) return;

    hudApi.setStatus("Сканирую задание...", "busy");
    let parsed = await parseTaskPage(false, false);
    if (!parsed.promptText && parsed.totalWidgets === 0) {
      hudApi.setStatus("Заданий не найдено", "idle");
      return;
    }

    const signature = getStaticPageSignature(parsed.totalWidgets);
    if (!force && signature === lastSolvedSignature) {
      hudApi.setStatus("Готов к работе", "idle");
      return;
    }

    if (parsed.totalWidgets === 0) {
      if (autoNext) {
        const nextBtn = findNextButton();
        if (nextBtn && !nextBtn.disabled) {
          lastSolvedSignature = signature;
          hudApi.setStatus("Переход дальше...", "ok");
          await sleep(800);
          nextBtn.click();
          return;
        }
      }
      hudApi.setStatus("Интерактивных полей нет", "idle");
      return;
    }

    if (parsed.drags.some((d) => !d.locked && getUnlockedPlacedDragTiles(d.widget).length > 0)) {
      hudApi.setStatus("Очищаю старые плитки...", "busy");
      parsed = await parseTaskPage(false, true);
    }

    const previousWrongAnswers = [];

    for (let attempt = 0; attempt <= MAX_ERROR_RETRIES; attempt++) {
      if (attempt > 0) {
        hudApi.setStatus(`Повторный разбор (${attempt + 1})...`, "busy");
        parsed = await parseTaskPage(true, true);
        if (parsed.totalWidgets === 0) break;
      }

      hudApi.setStatus(`Запрос к ИИ (попытка ${attempt + 1})...`, "busy");
      console.log(`[YU-AutoSolver] Попытка ${attempt + 1}: отправляем в API`, {
        inputs: parsed.inputs.map((x, i) => ({ i, locked: x.locked, val: x.currentVal })),
        selects: parsed.selects.length,
        choices: parsed.choices.length,
        macaroni: parsed.macaroni.length,
        drags: parsed.drags.map((x, i) => ({ i, locked: x.locked, tray: x.choiceOrigins.length })),
        polylines: parsed.polylines.map((x, i) => ({ i, locked: x.locked, points: x.areas.length })),
        images: parsed.images.map((i) => i.label)
      });

      const resp = await chrome.runtime.sendMessage({
        type: "SOLVE_UNIFIED_TASK",
        payload: {
          promptText: parsed.promptText,
          images: parsed.images,
          previousWrongAnswers
        }
      });

      if (!resp?.ok) {
        console.error("[YU-AutoSolver] Ошибка API:", resp?.error);
        hudApi.setStatus(`Ошибка: ${String(resp?.error || "API").slice(0, 42)}`, "err");
        break;
      }

      const ans = resp.data || {};
      console.log("[YU-AutoSolver] Ответ модели:", ans);

      hudApi.setStatus("Заполняю ответы...", "busy");
      await applyAnswers(parsed, ans);

      if (!autoSubmit) {
        hudApi.setStatus("Готово! Проверь ответы", "ok");
        break;
      }

      hudApi.setStatus("Отправляю ответ...", "busy");
      await sleep(400);
      const submitBtn = findSubmitButton();
      if (!submitBtn || submitBtn.disabled) {
        hudApi.setStatus("Заполнено", "ok");
        break;
      }

      submitBtn.click();
      const result = await waitForSubmitResult();

      if (result.status === "next") {
        hudApi.setStatus("Решено верно!", "ok");
        if (autoNext && result.btn) {
          await sleep(500);
          result.btn.click();
        }
        break;
      }

      if (result.status === "retry") {
        const remaining = getRemainingAttempts();
        console.warn(`[YU-AutoSolver] Ответ неверный. Осталось попыток: ${remaining}`);

        if (attempt < MAX_ERROR_RETRIES && remaining > 0) {
          hudApi.setStatus(`Ошибка, исправляю (попыток: ${remaining})`, "busy");
          previousWrongAnswers.push({
            inputs: ans.inputs,
            selects: ans.selects,
            choices: ans.choices,
            macaroni: ans.macaroni,
            drags: ans.drags,
            polylines: ans.polylines
          });
          await sleep(400);
          result.btn.click();
          await sleep(900);
          continue;
        }
        hudApi.setStatus("Попытки закончились", "err");
        break;
      }

      hudApi.setStatus("Ответ отправлен", "ok");
      break;
    }

    lastSolvedSignature = signature;
  } finally {
    isSolving = false;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "SOLVE_NOW") {
    lastSolvedSignature = null;
    trySolveCurrentTask(true).then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});

hudApi.init();

let debounceTimer = null;
const observer = new MutationObserver(() => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    trySolveCurrentTask(false);
  }, 800);
});
observer.observe(document.body, { childList: true, subtree: true });

setTimeout(() => trySolveCurrentTask(false), 900);