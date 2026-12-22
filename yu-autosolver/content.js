const SITE_CONFIG = {
  buildNote: "Unified build: DOM-селекторы education.yandex.ru (2026-11-25..27) + точный drag",
  problemBlock: ".problem-block",
  kindText: "problem-block_kind_text",
  markerInline: "problem-block_marker-type_inline",
  markerChoice: "problem-block_marker-type_choice",
  markerMacaroni: "problem-block_marker-type_macaroni",
  markerDragImage: "problem-block_marker-type_dragimage",
  markerPolylines: "problem-block_marker-type_polylines",
  markerChooseImage: "problem-block_marker-type_chooseimage",
  markerDiskUrl: "problem-block_marker-type_diskurl",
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
  dragChoices: "img.marker-dragimage__choice, span.marker-dragimage__choice, .marker-dragimage__choice",
  dragInAnswerClass: "marker-dragimage__choice_in-answer",
  dragUserAnswerClass: "marker-dragimage__user-answer",
  dragDisabledClass: "marker-dragimage__choice_disabled",
  polyWidget: ".marker.marker_type_polylines",
  polyBg: "img.marker-polylines__background",
  polyAreas: "rect.marker-polylines__hit-area-rect",
  chooseImageWidget: ".MarkerChooseImage, .marker.marker_type_chooseimage",
  chooseImageBg: "img.MarkerChooseImage-Background",
  chooseImageHitArea: "label.HitArea.MarkerChooseImage-HitArea",
  lessonBar: ".lesson-bar__plate",
  retryBtnSpan: "#problemBar\\.tryOnceAgain",
  availableAttemptBadge: ".attempts-counter__badge_status_available"
};

const FIELD_MATCH_TOLERANCE_PX = 28;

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
let pendingForceRun = false;
let forceRetryConsumed = false;
let pageContinueClicks = 0;

window.__yaAutosolverState = {
  running: false,
  done: false,
  lastStatus: "",
  lastError: null
};

function publishState() {
  const snapshot = { ...window.__yaAutosolverState };
  try {
    document.documentElement.dataset.yaAutosolverState = JSON.stringify(snapshot);
  } catch {}
  document.dispatchEvent(
    new CustomEvent("ya-autosolver:state", {
      detail: snapshot
    })
  );
}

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
  setStatus(text, mode = "idle") {
    if (mode === "idle" && text === "Готов к работе" && window.__yaAutosolverState.lastError) {
      return;
    }
    window.__yaAutosolverState.lastStatus = String(text || "");
    if (mode === "ok" || mode === "idle") {
      window.__yaAutosolverState.lastError = null;
    } else if (mode === "err" || mode === "error") {
      window.__yaAutosolverState.lastError = String(text || "");
    }
    publishState();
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

function hasClosedSpoilers(rootEl = document) {
  return Boolean(rootEl.querySelector(".spoiler__content_closed"));
}

async function openAllClosedSpoilers(rootEl = document) {
  const closed = Array.from(rootEl.querySelectorAll(".spoiler__content_closed"));
  if (!closed.length) return 0;
  let opened = 0;
  for (const content of closed) {
    const spoiler = content.closest(".spoiler");
    const caption = spoiler?.querySelector(".spoiler__caption");
    if (caption) {
      dispatchFullClick(caption);
      await sleep(250);
    }
    if (content.classList.contains("spoiler__content_closed")) {
      content.classList.remove("spoiler__content_closed");
    }
    opened++;
  }
  return opened;
}

function detectCodeMirrors() {
  // 1. Сначала ищем CodeMirror 6 (.cm-editor) — на нём сделан главный редактор решения
  const cm6List = Array.from(document.querySelectorAll(".cm-editor")).filter((el) => {
    const content = el.querySelector(".cm-content");
    if (!content) return false;
    if (content.getAttribute("contenteditable") === "false") return false;
    const r = el.getBoundingClientRect();
    return r.width >= 120 && r.height >= 80;
  });

  if (cm6List.length > 0) {
    cm6List.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    const el = cm6List[0];
    const contentEl = el.querySelector(".cm-content");
    return [
      {
        index: 0,
        kind: "cm6",
        cmEl: el,
        contentEl,
        wrapperEl: el.parentElement || el,
        textarea: null,
        langClass: "",
        initialCode: getCodeMirrorValue({ kind: "cm6", cmEl: el, contentEl })
      }
    ];
  }

  // 2. Fallback: CodeMirror 5 (.CodeMirror), если попалась старая задача
  const all = Array.from(document.querySelectorAll(".CodeMirror"));
  const editable = all.filter((cmEl) => {
    const inst = cmEl.CodeMirror || cmEl.parentElement?.CodeMirror || null;
    if (inst && typeof inst.getOption === "function") {
      try {
        if (inst.getOption("readOnly")) return false;
      } catch {}
    }
    const cls = `${cmEl.className || ""} ${cmEl.parentElement?.className || ""}`;
    if (/readonly|read-only|disabled/i.test(cls)) return false;

    const r = cmEl.getBoundingClientRect();
    return r.width >= 120 && r.height >= 80;
  });

  const list = editable.length > 0 ? editable : all;
  list.sort((a, b) => {
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    return rb.width * rb.height - ra.width * ra.height;
  });

  const targetList = list.length > 1 ? [list[0]] : list;
  return targetList
    .map((cmEl, index) => {
      const wrapperEl = cmEl.closest(".react-codemirror2") || cmEl.parentElement || cmEl;
      const langMatch = `${wrapperEl.className || ""} ${cmEl.className || ""}`.match(/lang-[a-z0-9_-]+/i);
      return {
        index,
        kind: "cm5",
        cmEl,
        contentEl: null,
        wrapperEl,
        textarea: cmEl.querySelector("textarea") || wrapperEl.querySelector("textarea"),
        langClass: langMatch ? langMatch[0] : "",
        initialCode: ""
      };
    })
    .map((ed) => ({ ...ed, initialCode: getCodeMirrorValue(ed) }));
}

function getCodeMirrorValue(ed) {
  if (ed.kind === "cm6") {
    const content = ed.contentEl || ed.cmEl?.querySelector(".cm-content");
    if (!content) return "";
    const lines = Array.from(content.querySelectorAll(".cm-line"));
    if (lines.length) {
      return lines.map((n) => (n.textContent || "").replace(/\u200b/g, "")).join("\n");
    }
    return (content.innerText || "").replace(/\u200b/g, "");
  }

  const inst = ed.cmEl?.CodeMirror || ed.wrapperEl?.CodeMirror || null;
  if (inst && typeof inst.getValue === "function") {
    try { return String(inst.getValue() ?? ""); } catch {}
  }
  if (ed.textarea && typeof ed.textarea.value === "string" && ed.textarea.value) {
    return ed.textarea.value;
  }
  const linesEl = ed.cmEl?.querySelector(".CodeMirror-lines");
  if (linesEl) {
    const lineNodes = Array.from(linesEl.querySelectorAll(".CodeMirror-line"));
    if (lineNodes.length) {
      return lineNodes.map((n) => (n.textContent || "").replace(/\u200b/g, "")).join("\n");
    }
    return (linesEl.innerText || "").replace(/\u200b/g, "");
  }
  return "";
}

async function typeTextIntoCm6(content, targetCode) {
  content.focus();
  await sleep(60);

  // Полностью выделяем и очищаем старый текст перед набором
  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(content);
  sel.removeAllRanges();
  sel.addRange(range);
  document.execCommand("delete", false, null);
  await sleep(60);

  // Печатаем по 1–2 символа с имитацией нажатий клавиш (без Backspace в конце)
  const chars = Array.from(targetCode);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const keyName = ch === "\n" ? "Enter" : ch;
    const keyCode = ch === "\n" ? 13 : ch.charCodeAt(0);

    content.dispatchEvent(
      new KeyboardEvent("keydown", { key: keyName, keyCode, bubbles: true, cancelable: true })
    );
    document.execCommand("insertText", false, ch);
    content.dispatchEvent(
      new KeyboardEvent("keyup", { key: keyName, keyCode, bubbles: true, cancelable: true })
    );

    // Небольшая пауза между символами для естественного ввода
    await sleep(ch === "\n" ? 35 : 15 + Math.floor(Math.random() * 15));
  }
}

async function applyCodeEditors(parsed, codeMap) {
  if (!parsed.codeEditors?.length) return;
  for (const ed of parsed.codeEditors) {
    const targetCode = codeMap?.[String(ed.index)];
    if (typeof targetCode !== "string" || !targetCode.trim()) {
      window.__yaAutosolverState.lastError = "code_editor_no_answer";
      window.__yaAutosolverState.done = false;
      publishState();
      continue;
    }

    const expected = targetCode.trimEnd();
    let applied = false;

    for (let attempt = 0; attempt < 2 && !applied; attempt++) {
      if (ed.kind === "cm6") {
        const content = ed.contentEl || ed.cmEl?.querySelector(".cm-content");
        if (content) {
          ed.cmEl.scrollIntoView({ behavior: "instant", block: "center" });
          content.click();
          content.focus();
          await sleep(60);

          if (attempt === 0) {
            await typeTextIntoCm6(content, targetCode);
          } else {
            // Запасной вариант: полное выделение и чистая замена без удаления последнего символа
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(content);
            sel.removeAllRanges();
            sel.addRange(range);
            document.execCommand("insertText", false, targetCode);
          }
        }
      } else {
        const inst = ed.cmEl?.CodeMirror || ed.wrapperEl?.CodeMirror || null;
        if (inst && typeof inst.setValue === "function") {
          try {
            inst.setValue(targetCode);
            if (typeof inst.focus === "function") inst.focus();
          } catch {}
        } else {
          const focusTarget = ed.textarea || ed.cmEl;
          focusTarget?.focus?.();
          try {
            document.execCommand("selectAll", false, null);
            document.execCommand("insertText", false, targetCode);
          } catch {}
        }
      }

      await sleep(180);
      applied = getCodeMirrorValue(ed).trimEnd() === expected;
    }

    if (!applied) {
      window.__yaAutosolverState.lastError = "code_editor_apply_failed";
      window.__yaAutosolverState.done = false;
      publishState();
    } else {
      ed.wrapperEl.dispatchEvent(new Event("input", { bubbles: true }));
      ed.wrapperEl.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
}

function findPriorityContinueButton() {
  const isUsable = (btn) => {
    if (!btn || btn.disabled || btn.getAttribute("aria-disabled") === "true") return false;
    const r = btn.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  // 1) Приоритетная кнопка «Продолжение» по спецклассу
  const byClass = Array.from(
    document.querySelectorAll("button.problem-run__continue-btn")
  );
  for (const btn of byClass) {
    if (isUsable(btn)) return btn;
  }
  // 2) Вторая ступень цепочки внутри ASIDE.lesson-bar > .lesson-bar__plate
  const inLessonBar = Array.from(
    document.querySelectorAll(
      "aside.lesson-bar .lesson-bar__plate button, .lesson-bar button"
    )
  );
  for (const btn of inLessonBar) {
    if (!isUsable(btn)) continue;
    const txt = (btn.textContent || "").replace(/\s+/g, " ").trim();
    if (/^(дальше|продолжение|продолжить)$/i.test(txt)) {
      return btn;
    }
  }
  return null;
}

function findPageContinueButton() {
  const priorityBtn = findPriorityContinueButton();
  if (priorityBtn) return priorityBtn;
  const candidates = Array.from(document.querySelectorAll("button, [role='button']"));
  for (const el of candidates) {
    if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
    if (el.closest(`${SITE_CONFIG.lessonBar}, [class*="paginator"], [class*="pagination"]`)) continue;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const text = cleanText(el.innerText || el.textContent || "");
    if (!text || /^ответить$/i.test(text)) continue;
    if (/продолжить|продолжени|дальше|далее|следующ/i.test(text)) return el;
  }
  return null;
}

function findRetryButton() {
  const bar = document.querySelector(SITE_CONFIG.lessonBar);
  if (!bar) return null;
  const span = bar.querySelector(SITE_CONFIG.retryBtnSpan);
  if (span) return span.closest("button") || span;
  return findBarButton(["ещё раз", "еще раз", "попробовать"]);
}

function getRemainingAttempts() {
  const a11yEl =
    document.querySelector(".attempts-counter .A11yHidden") ||
    document.querySelector(`${SITE_CONFIG.lessonBar} .A11yHidden`);
  if (a11yEl) {
    const m = (a11yEl.textContent || "").match(/Осталось\s+(\d+)/i);
    if (m) return Number(m[1]);
  }
  const bar = document.querySelector(SITE_CONFIG.lessonBar);
  if (!bar) return 0;
  return bar.querySelectorAll(
    `${SITE_CONFIG.availableAttemptBadge}, .attempts-counter__badge_status_active`
  ).length;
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
  // Позиция важнее классов: копии в стопках лотка могут иметь in-answer,
  // но фактически свободны, пока их центр не совпал с полем.
  const widget = dragWidget || el.closest(SITE_CONFIG.dragWidget);
  if (!widget) return el.classList.contains(SITE_CONFIG.dragInAnswerClass);
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const fields = Array.from(widget.querySelectorAll(SITE_CONFIG.dragFields));
  return fields.some((f) => {
    const fc = getFieldCenter(f);
    return Math.hypot(cx - fc.x, cy - fc.y) <= FIELD_MATCH_TOLERANCE_PX;
  });
}

function isLockedExampleDragTile(el, dragWidget) {
  // Пример системы на поле: in-answer стоит на поле, но это не ответ пользователя.
  return (
    el.classList.contains(SITE_CONFIG.dragInAnswerClass) &&
    !el.classList.contains(SITE_CONFIG.dragUserAnswerClass) &&
    isDragTilePlaced(el, dragWidget)
  );
}

function getLockedDragFieldIndices(dragWidget, sortedFields) {
  const locked = new Set();
  const tiles = Array.from(dragWidget.querySelectorAll(SITE_CONFIG.dragChoices));
  sortedFields.forEach((fieldEl, idx) => {
    const fc = getFieldCenter(fieldEl);
    const hasExample = tiles.some((el) => {
      if (!isLockedExampleDragTile(el, dragWidget)) return false;
      const r = el.getBoundingClientRect();
      return Math.hypot(r.left + r.width / 2 - fc.x, r.top + r.height / 2 - fc.y) <= FIELD_MATCH_TOLERANCE_PX;
    });
    if (hasExample) locked.add(idx);
  });
  return locked;
}

function getUnlockedPlacedDragTiles(dragWidget) {
  if (isElementLockedCorrect(dragWidget)) return [];
  return Array.from(dragWidget.querySelectorAll(SITE_CONFIG.dragChoices)).filter(
    (el) =>
      isChoiceInteractable(el) &&
      isDragTilePlaced(el, dragWidget) &&
      !isLockedExampleDragTile(el, dragWidget)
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
    const text = cleanText(el.textContent);

    const existing = stacks.find(
      (s) =>
        Math.hypot(s.left - left, s.top - top) < 10 &&
        ((src && s.src === src) || (text && s.text === text) || (!src && !text))
    );
    if (existing) {
      existing.el = el;
      existing.width = r.width;
      existing.height = r.height;
      existing.count += 1;
    } else {
      stacks.push({ el, left, top, width: r.width, height: r.height, src, text, count: 1 });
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
  for (const item of trayItems) {
    if (item.el.tagName === "IMG") await waitForImage(item.el);
  }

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
      if (item.el.tagName === "IMG") {
        ctx.drawImage(item.el, item.left, item.top, r.width, r.height);
      } else {
        ctx.save();
        ctx.fillStyle = "#f2f2f7";
        ctx.strokeStyle = "#34c759";
        ctx.lineWidth = 2;
        ctx.fillRect(item.left, item.top, r.width, r.height);
        ctx.strokeRect(item.left, item.top, r.width, r.height);
        ctx.fillStyle = "#111111";
        ctx.font = "14px monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(item.text || item.el.textContent || "", item.left + r.width / 2, item.top + r.height / 2, Math.max(10, r.width - 8));
        ctx.restore();
      }
    });

    const lockedFieldIdx = getLockedDragFieldIndices(dragWidget, fields);
    fields.forEach((f, idx) => {
      const fc = getFieldCenter(f);
      const cx = fc.x - wRect.left;
      const cy = fc.y - wRect.top;
      const x = cx - slotW / 2;
      const y = cy - slotH / 2;
      const isLockedField = lockedFieldIdx.has(idx);

      ctx.save();
      ctx.strokeStyle = isLockedField ? "rgba(142, 142, 147, 0.9)" : "rgba(211, 47, 47, 0.9)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(x, y, slotW, slotH);
      ctx.restore();

      drawBadge(x + 1, y + 1, isLockedField ? `F${idx} locked` : `F${idx}`, isLockedField ? "#8e8e93" : "#c62828");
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

async function renderChooseImageWidgetToDataUrl(widget, hitAreas) {
  const bgImg = widget.querySelector(SITE_CONFIG.chooseImageBg);
  if (bgImg) await waitForImage(bgImg);

  const wRect = widget.getBoundingClientRect();
  const w = Math.round(wRect.width || bgImg?.naturalWidth || 640);
  const h = Math.round(wRect.height || bgImg?.naturalHeight || 360);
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

    hitAreas.forEach((label, idx) => {
      const r = label.getBoundingClientRect();
      const x = r.left - wRect.left;
      const y = r.top - wRect.top;

      ctx.save();
      ctx.strokeStyle = "#1565c0";
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, Math.max(12, r.width), Math.max(12, r.height));

      const text = `H${idx}`;
      ctx.font = "bold 11px monospace";
      const tw = ctx.measureText(text).width + 6;
      const bx = x;
      const by = Math.max(0, y - 13);

      ctx.fillStyle = "#1565c0";
      ctx.fillRect(bx, by, tw, 13);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(text, bx + 3, by + 10);
      ctx.restore();
    });

    return canvas.toDataURL("image/jpeg", 0.92);
  } catch (err) {
    console.warn("[YU-AutoSolver] Не удалось отрисовать chooseimage на canvas:", err);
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
      ctx.selects.push({ el: selectEl, options, locked, kind: "select" });

      if (locked) {
        return `[SEL_${id} = "${selectedText}" (УЖЕ ВЕРНО И ЗАБЛОКИРОВАНО)]`;
      }
      const optsStr = options.map((t, i) => `${i}="${t}"`).join(" | ");
      const errStr = (ctx.isRetry && selectedText && selectedText !== "?")
        ? ` (БЫЛО ВЫБРАНО: "${selectedText}" — ОШИБКА, ИСПРАВЬ)`
        : "";
      return `[SEL_${id}: ${optsStr}${errStr}]`;
    }

    // Compact choice (экранная клавиатура: задание №14, таблица истинности 0/1)
    const compactInput = node.querySelector(
      "input.inline-input_type_choice-compact[data-switchable]"
    );
    if (compactInput) {
      const id = ctx.selects.length;
      // НЕ isElementLockedCorrect(compactInput): атрибут readonly="" у compact-полей стоит всегда.
      const cls = `${node.className || ""} ${compactInput.className || ""}`;
      const locked =
        /\binline-input_read-only\b|\binline-input_theme_correct\b|\b_locked\b/.test(cls) &&
        !/\binline-input_theme_incorrect\b/.test(cls);
      const selectedText = (compactInput.value || "").trim() || "?";
      const options = ["0", "1"];
      ctx.selects.push({ el: compactInput, options, locked, kind: "compact_choice" });
      if (locked) {
        return `[SEL_${id} = "${selectedText}" (УЖЕ ВЕРНО И ЗАБЛОКИРОВАНО)]`;
      }
      const optsStr = options.map((t, i) => `${i}="${t}"`).join(" | ");
      const errStr =
        ctx.isRetry && selectedText && selectedText !== "?"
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
    chooseImages: [],
    codeEditors: [],
    diskUrls: [],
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
        text: u.text || "",
        left: u.left,
        top: u.top,
        width: u.width,
        height: u.height,
        count: u.count
      }));
      const lockedFieldIdx = getLockedDragFieldIndices(dragWidget, fields);
      const freeFieldList = fields.map((_, i) => i).filter((i) => !lockedFieldIdx.has(i));
      const lockedFieldList = [...lockedFieldIdx];
      ctx.drags.push({ widget: dragWidget, fields, choiceOrigins, locked: false, lockedFieldIdx });

      if (trayItems.length === 0) {
        window.__yaAutosolverState.lastError = "dragimage_tray_empty";
        window.__yaAutosolverState.done = false;
        publishState();
        ctx.promptLines.push(`[DRAG_${id}] (нет доступных плиток в лотке)`);
        continue;
      }

      const dataUrl = await renderDragWidgetToDataUrl(dragWidget, fields, trayItems);
      if (dataUrl) {
        ctx.images.push({ label: `DRAG_${id}`, dataUrl });
      }
      const stackInfo = trayItems
        .map((u, idx) => {
          const base = u.count > 1 ? `C${idx} (стопка x${u.count})` : `C${idx}`;
          return u.text ? `${base}="${u.text}"` : base;
        })
        .join(", ");
      ctx.promptLines.push(
        `[DRAG_${id}] Визуальное перетаскивание (смотри изображение DRAG_${id}; красные слоты F0..F${fields.length - 1}, свободные поля: ${freeFieldList.join(",") || "нет"}${lockedFieldList.length ? `; поля ${lockedFieldList.join(",")} уже заполнены примерами (locked) — НЕ клади туда плитки` : ""}, синие плитки: ${stackInfo}; плитки из стопки можно использовать несколько раз).`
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
      continue;
    }

    if (block.classList.contains(SITE_CONFIG.markerChooseImage)) {
      const widget = block.querySelector(SITE_CONFIG.chooseImageWidget) || block;
      const hitAreas = Array.from(widget.querySelectorAll(SITE_CONFIG.chooseImageHitArea));
      if (hitAreas.length === 0) continue;

      const locked = isElementLockedCorrect(widget);
      const id = ctx.chooseImages.length;
      ctx.chooseImages.push({ widget, hitAreas, locked });

      if (locked) {
        ctx.promptLines.push(`[CHOOSE_IMG_${id}] (УЖЕ ВЕРНО И ЗАБЛОКИРОВАНО, НЕ МЕНЯТЬ)`);
        continue;
      }

      const dataUrl = await renderChooseImageWidgetToDataUrl(widget, hitAreas);
      if (dataUrl) {
        ctx.images.push({ label: `CHOOSE_IMG_${id}`, dataUrl });
      }
      ctx.promptLines.push(
        `[CHOOSE_IMG_${id}] Выбери нужные области на картинке (смотри изображение CHOOSE_IMG_${id}; синие рамки H0..H${hitAreas.length - 1}). Верни массив индексов в поле "chooseImages".`
      );
      continue;
    }

    if (block.classList.contains(SITE_CONFIG.markerDiskUrl)) {
      const id = ctx.diskUrls.length;
      ctx.diskUrls.push({ block });
      ctx.promptLines.push(
        `[DISKURL_${id}] Требуется ссылка на реальный файл пользователя на Яндекс Диске — НЕ выдумывай ссылку.`
      );
    }
  }

  // Кодовые редакторы CodeMirror (вне problem-block, split-view уроки)
  try {
    const editors = detectCodeMirrors();
    if (editors.length) {
      const mainEl = document.querySelector("main") || document.body;
      let pageText = mainEl ? cleanText(mainEl.innerText || "") : "";
      for (const ed of editors) {
        if (ed.initialCode) pageText = pageText.split(cleanText(ed.initialCode)).join(" ");
      }
      const h1 = cleanText(document.querySelector("h1")?.innerText || "");
      const skipLine = /^(ответить|продолжить|дальше|далее|назад|\d+(\s*\d+)*|\.+)$/i;
      const instruction = pageText
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s && !skipLine.test(s))
        .join("\n")
        .slice(0, 1500);
      if (h1 || instruction) {
        ctx.promptLines.unshift([h1, instruction].filter(Boolean).join("\n"));
      }
      for (const ed of editors) {
        ctx.codeEditors.push(ed);
        let extraInfo = "";
        const allCm = Array.from(document.querySelectorAll(".CodeMirror"));
        const testCms = allCm.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width < 120 || r.height < 80;
        });
        if (testCms.length) {
          const testTexts = testCms.map((el) => getCodeMirrorValue({ cmEl: el })).filter(Boolean);
          if (testTexts.length) {
            extraInfo += `\nТестовые данные / Ввод-вывод на странице:\n${testTexts.join("\n")}`;
          }
        }
        const errPlacards = Array.from(document.querySelectorAll("[class*='error'], [class*='fail'], [class*='status'], .badge")).map(el => cleanText(el.innerText || "")).filter(t => /неверн|ошибк|fail|error/i.test(t));
        if (errPlacards.length) {
          extraInfo += `\nСтатус ошибки / Тест:\n${errPlacards.join("; ")}`;
        }

        ctx.promptLines.push(
          `[CODE_${ed.index}] Редактор кода. Верни ПОЛНЫЙ исправленный код в codeEditors["${ed.index}"], сохранив нетронутые строки стартера как есть, без markdown-обёртки.${extraInfo}\nСтартовый код:\n${ed.initialCode}`
        );
      }
    }
  } catch (e) {
    console.warn("[YU-AutoSolver] CodeMirror detect failed:", e);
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
    ctx.polylines.length +
    ctx.chooseImages.length +
    ctx.codeEditors.length;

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
  const prevVal = el.value;
  const proto = el.tagName === "TEXTAREA"
    ? window.HTMLTextAreaElement.prototype
    : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  const tracker = el._valueTracker;
  if (tracker && typeof tracker.setValue === "function") {
    tracker.setValue(prevVal === String(value) ? "" : prevVal);
  }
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

function getCompactKeyboardButtons() {
  return Array.from(
    document.querySelectorAll(
      ".keyboard__portal aside.keyboard__content button.keyboard__key, aside.keyboard__content button.keyboard__key"
    )
  ).filter((btn) => {
    const r = btn.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

async function waitForCompactKeyboard(timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const buttons = getCompactKeyboardButtons();
    if (buttons.length > 0) return buttons;
    await sleep(60);
  }
  return [];
}

async function fillCompactChoice(selectItem, targetValue) {
  const input = selectItem?.el;
  if (!input) return false;
  const desired = String(targetValue ?? "").trim();
  if (!desired) return false;
  if (selectItem.locked) return true;
  if ((input.value || "").trim() === desired) return true;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      input.scrollIntoView({ block: "center", inline: "center" });
    } catch {}
    await sleep(100);
    // Открываем/перенацеливаем общую клавиатуру: синтетический клик по input её не открывает (проверено вживую)
    try {
      input.focus({ preventScroll: true });
    } catch {
      try {
        input.focus();
      } catch {}
    }
    await sleep(120);
    const enterOpts = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    input.dispatchEvent(new KeyboardEvent("keydown", enterOpts));
    input.dispatchEvent(new KeyboardEvent("keyup", enterOpts));
    await sleep(400);
    const buttons = await waitForCompactKeyboard(1500);
    if (!buttons.length) {
      await sleep(200);
      continue;
    }
    const keyBtn = buttons.find((btn) => (btn.textContent || "").trim() === desired);
    if (!keyBtn) {
      await sleep(200);
      continue;
    }
    dispatchFullClick(keyBtn);
    await sleep(400);
    if ((input.value || "").trim() === desired) {
      return true;
    }
  }
  return (input.value || "").trim() === desired;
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
  const initialCount = countShapes();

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

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt === 0) {
        await smoothMouseDrag(x1, y1, x2, y2, areaA.el);
      } else if (attempt === 1) {
        dispatchFullClick(areaA.el);
        await sleep(140);
        dispatchFullClick(areaB.el);
      } else {
        await smoothMouseDrag(x1, y1, x2, y2, areaA.el, DRAG_TUNING, true);
      }
      await sleep(140);
      if (drawSvg && countShapes() > before) break;
      if (!drawSvg) break;
    }
  }

  if (drawSvg && countShapes() <= initialCount) {
    window.__yaAutosolverState.lastError = "polylines_not_drawn";
    window.__yaAutosolverState.done = false;
    publishState();
    hudApi.setStatus("polylines_not_drawn", "err");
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
    const sameSrc =
      (Boolean(relOrigin.src) && el.getAttribute("src") === relOrigin.src) ||
      (Boolean(relOrigin.text) && cleanText(el.textContent) === cleanText(relOrigin.text));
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

  const lockedFieldIdx = dragItem.lockedFieldIdx || getLockedDragFieldIndices(widget, fields);
  const dedupedByField = new Map();
  for (const m of moves) {
    const choiceIdx = parseIndex(m?.choice);
    const fieldIdx = parseIndex(m?.field);
    if (choiceIdx >= 0 && fieldIdx >= 0 && !lockedFieldIdx.has(fieldIdx)) {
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

  const missingFields = [...dedupedByField.values()]
    .filter(({ fieldIdx }) => !findTileAtField(widget, fields, fieldIdx))
    .map(({ fieldIdx }) => fieldIdx);
  if (missingFields.length > 0) {
    window.__yaAutosolverState.lastError = `dragimage_missing:${missingFields.join(",")}`;
    window.__yaAutosolverState.done = false;
    publishState();
  }
}

async function fillChooseImageWidget(item, indices) {
  if (item.locked || isElementLockedCorrect(item.widget)) return;
  const arr = (Array.isArray(indices) ? indices : [indices]).map(parseIndex).filter((i) => i >= 0);

  for (let i = 0; i < item.hitAreas.length; i++) {
    const label = item.hitAreas[i];
    const input = label.querySelector('input[type="checkbox"], input[type="radio"]');
    const shouldCheck = arr.includes(i);
    const getChecked = () =>
      Boolean(input?.checked) || label.classList.contains("HitArea_status_checked");
    let isChecked = getChecked();

    if (shouldCheck !== isChecked && !isElementLockedCorrect(label)) {
      label.scrollIntoView({ behavior: "instant", block: "center" });
      await sleep(80);
      for (let retry = 0; retry < 3; retry++) {
        if (retry === 2 && input) input.click();
        else dispatchFullClick(label);
        await sleep(140);
        isChecked = getChecked();
        if (isChecked === shouldCheck) break;
      }
      if (getChecked() !== shouldCheck) {
        window.__yaAutosolverState.lastError = `chooseimage_mismatch_${i}`;
        window.__yaAutosolverState.done = false;
        publishState();
      }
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
        if (item.kind === "compact_choice") {
          await fillCompactChoice(item, item.options[parseIndex(optIdx)]);
        } else {
          await fillInlineSelect(item, parseIndex(optIdx));
        }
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

  if (ans.chooseImages && typeof ans.chooseImages === "object") {
    for (const [k, indices] of Object.entries(ans.chooseImages)) {
      const item = parsed.chooseImages[parseIndex(k)];
      if (item && !item.locked) {
        await fillChooseImageWidget(item, indices);
      }
    }
  }

  if (parsed.codeEditors?.length) {
    await applyCodeEditors(parsed, ans.codeEditors);
  }
}

async function waitForSubmitResult(attemptsBefore) {
  const prevAttempts = Number.isFinite(attemptsBefore) ? attemptsBefore : getRemainingAttempts();
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    const nextBtn = findNextButton();
    if (nextBtn && !nextBtn.disabled) {
      return { status: "next", btn: nextBtn };
    }
    const retryBtn = findRetryButton();
    if (retryBtn && !retryBtn.disabled) {
      return { status: "retry", btn: retryBtn, attemptsLeft: getRemainingAttempts() };
    }
    // Яндекс может не показывать кнопку повтора: неверный ответ виден
    // только по уменьшению счётчика попыток (карточка run/8, dragimage).
    const curAttempts = getRemainingAttempts();
    if (prevAttempts > 0 && curAttempts < prevAttempts) {
      return { status: "retry", btn: null, attemptsLeft: curAttempts };
    }
  }
  return { status: "unknown", btn: null };
}

// --- Главный цикл с работой над ошибками ---
async function trySolveCurrentTask(force = false) {
  if (isSolving) {
    if (force && !forceRetryConsumed) {
      pendingForceRun = true;
    }
    return;
  }
  if (!force) {
    forceRetryConsumed = false;
  }
  isSolving = true;
  const __prevSolvedSig = lastSolvedSignature;
  window.__yaAutosolverState.running = true;
  window.__yaAutosolverState.done = false;

  try {
    if (location.pathname !== lastPathname) {
      lastPathname = location.pathname;
      lastSolvedSignature = null;
      pageContinueClicks = 0;
      window.__yaAutosolverState.lastError = null;
      publishState();
    }

    const { enabled, autoSubmit, autoNext } = await chrome.storage.local.get({
      enabled: false,
      autoSubmit: false,
      autoNext: false
    });
    if (!enabled && !force) return;

    // Приоритет: если внизу экрана есть кнопка продолжения — нажать её первой, затем решать открывшееся задание
    if (pageContinueClicks < 5) {
      const continueBtn = findPriorityContinueButton();
      if (continueBtn) {
        pageContinueClicks++;
        lastSolvedSignature = null;
        forceRetryConsumed = false;
        hudApi.setStatus("Нажимаю Продолжить...", "busy");
        try {
          continueBtn.scrollIntoView({ block: "center", inline: "center" });
        } catch {}
        await sleep(150);
        dispatchFullClick(continueBtn);
        await sleep(900);
        pendingForceRun = true;
        return;
      }
    }

    hudApi.setStatus("Сканирую задание...", "busy");
    const openedSpoilers = await openAllClosedSpoilers();
    if (openedSpoilers > 0) {
      lastSolvedSignature = null;
    }
    let parsed = await parseTaskPage(false, false);
    if (!parsed.promptText && parsed.totalWidgets === 0) {
      const pageBtn0 = pageContinueClicks < 3 ? findPageContinueButton() : null;
      if (pageBtn0) {
        pageContinueClicks++;
        lastSolvedSignature = null;
        forceRetryConsumed = false;
        hudApi.setStatus("Нажимаю Продолжить...", "busy");
        pageBtn0.scrollIntoView({ behavior: "instant", block: "center" });
        await sleep(150);
        dispatchFullClick(pageBtn0);
        await sleep(900);
        pendingForceRun = true;
        return;
      }
      hudApi.setStatus("Заданий не найдено", "idle");
      return;
    }

    const signature = getStaticPageSignature(parsed.totalWidgets);
    if (!force && signature === lastSolvedSignature && !hasClosedSpoilers()) {
      hudApi.setStatus("Готов к работе", "idle");
      return;
    }

    if (parsed.totalWidgets === 0) {
      if (parsed.diskUrls.length > 0) {
        hudApi.setStatus("Нужна ссылка на Яндекс Диск (вручную)", "idle");
        return;
      }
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
      const pageBtn = pageContinueClicks < 3 ? findPageContinueButton() : null;
      if (pageBtn) {
        pageContinueClicks++;
        lastSolvedSignature = null;
        forceRetryConsumed = false;
        hudApi.setStatus("Нажимаю Продолжить...", "busy");
        pageBtn.scrollIntoView({ behavior: "instant", block: "center" });
        await sleep(150);
        dispatchFullClick(pageBtn);
        await sleep(900);
        pendingForceRun = true;
        return;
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

      // Ошибки виджетов из apply*: не даём ложному «Готово/Заполнено» затереть lastError
      const widgetErr = String(window.__yaAutosolverState.lastError || "");
      if (
        widgetErr === "polylines_not_drawn" ||
        widgetErr.startsWith("dragimage_missing") ||
        widgetErr.startsWith("chooseimage_mismatch")
      ) {
        window.__yaAutosolverState.done = false;
        publishState();
        if (attempt < MAX_ERROR_RETRIES) {
          previousWrongAnswers.push({
            polylines: ans.polylines,
            drags: ans.drags,
            chooseImages: ans.chooseImages,
            error: widgetErr
          });
          hudApi.setStatus(`Повтор (${attempt + 1}/${MAX_ERROR_RETRIES}): ${widgetErr}`, "err");
          await sleep(600 * (attempt + 1));
          continue;
        }
        hudApi.setStatus(widgetErr, "err");
        break;
      }

      // Кодовые редакторы: нет ответа модели или не удалось применить
      if (parsed.codeEditors?.length) {
        const codeErr = window.__yaAutosolverState.lastError;
        const missingCode = parsed.codeEditors.some(
          (ed) => typeof ans.codeEditors?.[String(ed.index)] !== "string" || !ans.codeEditors[String(ed.index)].trim()
        );
        if (missingCode || codeErr === "code_editor_apply_failed") {
          const errName = missingCode ? "code_editor_no_answer" : codeErr;
          window.__yaAutosolverState.lastError = errName;
          window.__yaAutosolverState.done = false;
          publishState();
          if (attempt < MAX_ERROR_RETRIES) {
            previousWrongAnswers.push({ codeEditors: ans.codeEditors, error: errName });
            hudApi.setStatus(`Повтор (${attempt + 1}/${MAX_ERROR_RETRIES}): ${errName}`, "err");
            await sleep(600 * (attempt + 1));
            continue;
          }
          hudApi.setStatus(errName, "err");
          break;
        }
      }

      // dragimage: лоток и свободные поля есть, а ходов модель не дала (карточка None)
      const dragNoMoves = parsed.drags.some((d, dragId) => {
        if (d.locked) return false;
        const lockedIdx = d.lockedFieldIdx || new Set();
        const hasFreeField = d.fields.some((_, fi) => !lockedIdx.has(fi));
        const hasTray = (d.choiceOrigins || []).length > 0;
        const movesForDrag = ans.drags?.[String(dragId)] ?? ans.drags?.[dragId];
        return hasFreeField && hasTray && (!Array.isArray(movesForDrag) || movesForDrag.length === 0);
      });
      if (dragNoMoves) {
        window.__yaAutosolverState.lastError = "dragimage_no_moves";
        window.__yaAutosolverState.done = false;
        publishState();
        if (attempt < MAX_ERROR_RETRIES) {
          previousWrongAnswers.push({ drags: ans.drags, error: "dragimage_no_moves" });
          hudApi.setStatus(`Повтор (${attempt + 1}/${MAX_ERROR_RETRIES}): dragimage_no_moves`, "err");
          await sleep(600 * (attempt + 1));
          continue;
        }
        hudApi.setStatus("dragimage_no_moves", "err");
        break;
      }

      // Проверка inline: незаблокированные поля остались пустыми (даже если модель не вернула inputs)
      if (parsed.inputs?.length) {
        const emptyAfterApply = parsed.inputs.some(
          (inp) => inp && !inp.locked && String(inp.el.value || "").trim() === ""
        );
        if (emptyAfterApply) {
          window.__yaAutosolverState.lastError = "inputs_empty_after_apply";
          window.__yaAutosolverState.done = false;
          publishState();
          if (attempt < MAX_ERROR_RETRIES) {
            previousWrongAnswers.push({ inputs: ans.inputs, error: "inputs_empty_after_apply" });
            hudApi.setStatus(`Повтор (${attempt + 1}/${MAX_ERROR_RETRIES}): inputs_empty_after_apply`, "err");
            await sleep(600 * (attempt + 1));
            continue;
          }
          hudApi.setStatus("inputs_empty_after_apply", "err");
          break;
        }
      }

      // Проверка selects/compact: незаблокированные поля остались пустыми
      if (parsed.selects?.length) {
        const emptySelectIdx = [];
        parsed.selects.forEach((item, idx) => {
          if (!item || item.locked) return;
          if (item.kind === "compact_choice") {
            if (!String(item.el?.value || "").trim()) emptySelectIdx.push(idx);
          } else {
            const txt = cleanText(
              item.el?.querySelector(".selected")?.innerText ||
                item.el?.querySelector(".select__control .select__text")?.innerText ||
                item.el?.querySelector(".select__control")?.innerText ||
                ""
            );
            if (!txt || txt === "?") emptySelectIdx.push(idx);
          }
        });
        if (emptySelectIdx.length > 0) {
          window.__yaAutosolverState.lastError = "selects_empty_after_apply";
          window.__yaAutosolverState.done = false;
          publishState();
          if (attempt < MAX_ERROR_RETRIES) {
            previousWrongAnswers.push({
              selects: ans.selects,
              error: `selects_empty_after_apply: empty=[${emptySelectIdx.join(",")}]`
            });
            hudApi.setStatus(`Повтор (${attempt + 1}/${MAX_ERROR_RETRIES}): selects_empty_after_apply`, "err");
            await sleep(600 * (attempt + 1));
            continue;
          }
          hudApi.setStatus("selects_empty_after_apply", "err");
          break;
        }
      }

      if (!autoSubmit) {
        hudApi.setStatus("Готово! Проверь ответы", "ok");
        break;
      }

      hudApi.setStatus("Отправляю ответ...", "busy");
      await sleep(400);
      const submitBtn = findSubmitButton();
      if (!submitBtn || submitBtn.disabled) {
        const dragIncomplete = parsed.drags.some((d) => {
          if (d.locked) return false;
          const lockedIdx = d.lockedFieldIdx || new Set();
          const hasFreeField = d.fields.some((_, fi) => !lockedIdx.has(fi));
          return hasFreeField && !(d.choiceOrigins || []).length;
        });
        if (dragIncomplete) {
          window.__yaAutosolverState.lastError = "dragimage_tray_empty";
          window.__yaAutosolverState.done = false;
          publishState();
          hudApi.setStatus("dragimage_tray_empty", "err");
          break;
        }
        hudApi.setStatus("Заполнено", "ok");
        break;
      }

      const attemptsBefore = getRemainingAttempts();
      submitBtn.click();
      const result = await waitForSubmitResult(attemptsBefore);

      if (result.status === "next") {
        hudApi.setStatus("Решено верно!", "ok");
        if (autoNext && result.btn) {
          await sleep(500);
          result.btn.click();
        }
        break;
      }

      if (result.status === "retry") {
        const remaining = Number.isFinite(result.attemptsLeft)
          ? result.attemptsLeft
          : getRemainingAttempts();
        console.warn(`[YU-AutoSolver] Ответ неверный. Осталось попыток: ${remaining}`);

        // Для страниц с редактором кода остаток попыток может возвращаться как 0, хотя исправление ошибок нужно продолжить
        const isCodeTask = parsed.codeEditors?.length > 0;
        const canRetry = attempt < MAX_ERROR_RETRIES && (remaining > 0 || isCodeTask);

        if (canRetry) {
          hudApi.setStatus(`Ошибка, исправляю (попыток: ${remaining > 0 ? remaining : '∞'})`, "busy");
          
          let actualCodeState = ans.codeEditors;
          if (parsed.codeEditors?.length) {
            const currentEditors = detectCodeMirrors();
            actualCodeState = {};
            for (const ed of currentEditors) {
              actualCodeState[String(ed.index)] = getCodeMirrorValue(ed);
            }
          }

          let testInfo = "";
          const allCm = Array.from(document.querySelectorAll(".CodeMirror"));
          const testCms = allCm.filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width < 120 || r.height < 80;
          });
          if (testCms.length) {
            const testTexts = testCms.map((el) => getCodeMirrorValue({ cmEl: el })).filter(Boolean);
            if (testTexts.length) {
              testInfo = testTexts.join("\n");
            }
          }
          const errPlacards = Array.from(document.querySelectorAll("[class*='error'], [class*='fail'], [class*='status'], .badge")).map(el => cleanText(el.innerText || "")).filter(t => /неверн|ошибк|fail|error/i.test(t));

          previousWrongAnswers.push({
            inputs: ans.inputs,
            selects: ans.selects,
            choices: ans.choices,
            macaroni: ans.macaroni,
            drags: ans.drags,
            polylines: ans.polylines,
            chooseImages: ans.chooseImages,
            codeEditors: actualCodeState,
            actualOutput: testInfo || undefined,
            errorPlacard: errPlacards.join("; ") || undefined,
            error: "code_test_failed"
          });
          await sleep(400);
          if (result.btn) {
            result.btn.click();
            await sleep(900);
          }
          continue;
        }
        window.__yaAutosolverState.lastError = "attempts_exhausted";
        window.__yaAutosolverState.done = false;
        publishState();
        hudApi.setStatus("Попытки закончились", "err");
        break;
      }

      window.__yaAutosolverState.lastError = "submit_unknown";
      window.__yaAutosolverState.done = false;
      publishState();
      hudApi.setStatus("submit_unknown: результат отправки не определён", "err");
      break;
    }

    if (!window.__yaAutosolverState.lastError) {
      lastSolvedSignature = signature;
    }
  } finally {
    const shouldRunPending = pendingForceRun && !forceRetryConsumed;
    pendingForceRun = false;
    if (shouldRunPending) {
      forceRetryConsumed = true;
      window.__yaAutosolverState.running = false;
      publishState();
      isSolving = false;
      setTimeout(() => {
        lastSolvedSignature = null;
        trySolveCurrentTask(true);
      }, 300);
    } else {
      if (force) forceRetryConsumed = false;
      const statusOk =
        window.__yaAutosolverState.lastError === null &&
        /заполнено|готово|решено|отправлен/i.test(window.__yaAutosolverState.lastStatus || "");
      window.__yaAutosolverState.running = false;
      window.__yaAutosolverState.done = Boolean(
        (lastSolvedSignature && lastSolvedSignature !== __prevSolvedSig) || statusOk
      );
      publishState();
      isSolving = false;
    }
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "SOLVE_NOW") {
    lastSolvedSignature = null;
    forceRetryConsumed = false;
    trySolveCurrentTask(true)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
  return false;
});

let debounceTimer = null;
const observer = new MutationObserver(() => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    trySolveCurrentTask(false);
  }, 800);
});
observer.observe(document.body, { childList: true, subtree: true });

window.__yaAutosolverRun = () => trySolveCurrentTask(true);

document.addEventListener("ya-autosolver:run", () => {
  lastSolvedSignature = null;
  forceRetryConsumed = false;
  trySolveCurrentTask(true);
});

// Запасной триггер без window-хука (CSP блокирует инжект <script>):
// внешний автоматизатор ставит document.documentElement.dataset.yaAutosolverRun = '1'
const attrObserver = new MutationObserver((mutations) => {
  for (const m of mutations) {
    if (m.type === "attributes" && m.attributeName === "data-ya-autosolver-run") {
      const val = document.documentElement.dataset.yaAutosolverRun;
      if (val && val !== "0" && val !== "false") {
        delete document.documentElement.dataset.yaAutosolverRun;
        lastSolvedSignature = null;
        forceRetryConsumed = false;
        trySolveCurrentTask(true);
      }
    }
  }
});
attrObserver.observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-ya-autosolver-run"]
});

// Bridge без инжекта <script> (CSP Яндекса его блокирует и спамит в консоль):
// автоматизатор работает через dataset.yaAutosolverRun и CustomEvent ya-autosolver:run.
document.documentElement.dataset.yaAutosolverBridge = "1";

publishState();

setTimeout(() => trySolveCurrentTask(false), 900);