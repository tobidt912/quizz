// Self-contained function executed inside tab ISOLATED world via chrome.scripting.executeScript.
// Must not reference external module bindings.
export function applyPageAnswer(payload) {
  "use strict";
  if (!payload || typeof payload !== "object") return { ok: false, reason: "invalid-payload" };
  const rects = Array.isArray(payload.rects) ? payload.rects : [];
  const openAnswer = typeof payload.openAnswer === "string" ? payload.openAnswer.trim() : "";
  const inputRect = payload.inputRect && typeof payload.inputRect === "object" ? payload.inputRect : null;

  function isClickableOption(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.localName || "").toLowerCase();
    const role = (el.getAttribute("role") || "").toLowerCase();
    if (tag === "button" || tag === "label" || tag === "input" ||
      role === "radio" || role === "checkbox" || role === "button" || role === "option" ||
      el.matches?.(".item-answer,.option,.answer-option,.choice,[data-testid*='option'],[data-test*='option'],[data-functional-selector^='answer-']")) {
      return true;
    }
    try {
      return typeof getComputedStyle === "function" && getComputedStyle(el).cursor === "pointer";
    } catch {
      return false;
    }
  }

  function findClickableTarget(rect) {
    if (!rect || ![rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)) return null;
    if (rect.width < 2 || rect.height < 2) return null;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (cx < 0 || cy < 0 || cx > (window.innerWidth || 0) || cy > (window.innerHeight || 0)) return null;
    let node = document.elementFromPoint(cx, cy);
    for (let depth = 0; node && depth < 8 && node !== document.body && node !== document.documentElement; depth += 1, node = node.parentElement) {
      if (isClickableOption(node)) return node;
    }
    return document.elementFromPoint(cx, cy);
  }

  const SELECTED_CLASS = /\b(?:selected-answer|border-selected-answer|is-selected|active-answer|answer-selected)\b/i;

  function isAlreadySelected(el) {
    if (!el) return false;
    const role = (el.getAttribute?.("role") || "").toLowerCase();
    if ((role === "radio" || role === "checkbox") && el.getAttribute("aria-checked") === "true") return true;
    if (el.getAttribute?.("aria-pressed") === "true" || el.getAttribute?.("aria-selected") === "true") return true;
    if ((el.localName || "").toLowerCase() === "input" && el.checked === true) return true;
    const input = el.querySelector?.("input[type='radio'],input[type='checkbox']");
    if (input && input.checked === true) return true;
    if (SELECTED_CLASS.test(String(el.getAttribute?.("class") || ""))) return true;
    const row = el.closest?.(".item-answer");
    if (row) {
      if (SELECTED_CLASS.test(String(row.getAttribute?.("class") || ""))) return true;
      if (row.querySelector?.(".selected-answer,.border-selected-answer")) return true;
    }
    return false;
  }

  let clicked = 0;
  let skippedSelected = 0;
  for (const rect of rects.slice(0, 8)) {
    const target = findClickableTarget(rect);
    if (!target) continue;
    if (isAlreadySelected(target)) {
      skippedSelected += 1;
      continue;
    }
    try {
      const innerInput = target.matches?.("label") ? target.querySelector("input[type='radio'],input[type='checkbox']") : null;
      const actionTarget = innerInput || target;
      if (typeof actionTarget.click === "function") {
        actionTarget.click();
        clicked += 1;
      }
    } catch {
      // Continue trying remaining targets.
    }
  }

  let filled = false;
  if (openAnswer && inputRect && [inputRect.left, inputRect.top, inputRect.width, inputRect.height].every(Number.isFinite)) {
    const cx = inputRect.left + inputRect.width / 2;
    const cy = inputRect.top + inputRect.height / 2;
    const node = document.elementFromPoint(cx, cy);
    const field = node?.closest?.("input,textarea,[contenteditable='true'],[role='textbox']") || node;
    if (field && (field.localName || "").toLowerCase() !== "body") {
      const tag = (field.localName || "").toLowerCase();
      if (tag === "input" && (field.type || "").toLowerCase() === "password") {
        return { ok: false, reason: "password-field" };
      }
      try {
        if (tag === "input" || tag === "textarea") {
          const proto = tag === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          if (setter) setter.call(field, openAnswer);
          else field.value = openAnswer;
          field.dispatchEvent(new Event("input", { bubbles: true }));
          field.dispatchEvent(new Event("change", { bubbles: true }));
          filled = true;
        } else if (field.isContentEditable || field.getAttribute?.("role") === "textbox") {
          field.textContent = openAnswer;
          field.dispatchEvent(new Event("input", { bubbles: true }));
          filled = true;
        }
      } catch {
        filled = false;
      }
    }
  }

  return { ok: clicked > 0 || skippedSelected > 0 || filled, clicked, skippedSelected, filled };
}
