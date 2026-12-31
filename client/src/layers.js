const MODAL = [
  ".file-lightbox", ".image-lightbox", ".search-overlay", ".settings-modal-backdrop",
  ".browser-viewer-backdrop", ".plugin-dialog-backdrop", ".ap-editor", ".skill-detail-backdrop", ".forest-bg-backdrop", ".code-review-backdrop"
].join(",");
const CONTEXT = ".bot-context-backdrop, .conversation-context-menu";
const POPOVER = ".floating-layer";
const LAYERS = [MODAL, CONTEXT, POPOVER].join(",");
const ALL = LAYERS + ",.toast";

let stack = [];
let toasts = [];
let topOrder = [];
const inerted = new Set();
const previousFocus = new WeakMap();
const dialogs = new WeakMap();
let focusHistory = [];
let lastPointerTarget = null;
let installed = false;

const supportsTopLayer = typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";

export function topLayer() {
  return stack.at(-1) || null;
}

export function canDismiss(selector) {
  const top = topLayer();
  return !top || top.matches(selector);
}

function kind(el) {
  if (el.matches(MODAL)) return "modal";
  if (el.matches(CONTEXT)) return "context";
  return "popover";
}

function usable(el) {
  return el instanceof HTMLElement && el.isConnected && el !== document.body && !el.closest("[inert]");
}

function setInert(desired) {
  for (const el of inerted) {
    if (!desired.has(el)) {
      el.removeAttribute("inert");
      inerted.delete(el);
    }
  }
  for (const el of desired) {
    if (!el.hasAttribute("inert")) {
      el.setAttribute("inert", "");
      inerted.add(el);
    }
  }
}

function updateInert() {
  let modalIndex = -1;
  for (let i = stack.length - 1; i >= 0; i--) {
    if (kind(stack[i]) === "modal") { modalIndex = i; break; }
  }
  const desired = new Set();
  if (modalIndex >= 0) {
    const active = new Set([...stack.slice(modalIndex), ...toasts]);
    const ancestors = new Set();
    for (const el of active) {
      for (let p = el.parentElement; p; p = p.parentElement) ancestors.add(p);
    }
    const walk = (parent) => {
      for (const child of parent.children) {
        if (active.has(child)) continue;
        if (ancestors.has(child)) walk(child);
        else if (!["SCRIPT", "STYLE", "LINK"].includes(child.tagName)) desired.add(child);
      }
    };
    walk(document.body);
  }
  setInert(desired);
}

function syncTopLayer() {
  if (!supportsTopLayer) return;
  let desired = [...stack, ...toasts];
  const top = topLayer();
  if (top && kind(top) === "context" && toasts.length) {
    desired = [...stack.slice(0, -1), ...toasts, top];
  }
  topOrder = topOrder.filter((el) => el.isConnected && desired.includes(el));

  // Preserve the longest lower part of the desired stack that is already ordered.
  let keep = 0;
  let last = -1;
  while (keep < desired.length) {
    const index = topOrder.indexOf(desired[keep]);
    if (index <= last) break;
    last = index;
    keep++;
  }

  const active = document.activeElement;
  const selection = active && (active.tagName === "TEXTAREA" || active.tagName === "INPUT")
    ? [active.selectionStart, active.selectionEnd] : null;
  let changed = false;
  for (const el of desired.slice(keep)) {
    try {
      if (!el.hasAttribute("popover")) {
        el.setAttribute("data-layer-top", "");
        el.setAttribute("popover", "manual");
      }
      if (el.matches(":popover-open")) el.hidePopover();
      el.showPopover();
      topOrder = topOrder.filter((x) => x !== el);
      topOrder.push(el);
      changed = true;
    } catch (err) {
      // Fall back to the z-index stack if the browser cannot use the top layer.
      el.removeAttribute("popover");
      el.removeAttribute("data-layer-top");
      console.warn("无法提升浮层", err);
    }
  }
  if (changed && usable(active) && document.activeElement !== active) {
    active.focus({ preventScroll: true });
    try {
      if (selection && selection[0] != null) active.setSelectionRange(selection[0], selection[1]);
    } catch {}
  }
}

function previousOutside(el) {
  if (lastPointerTarget && usable(lastPointerTarget) && !el.contains(lastPointerTarget)) {
    const focused = document.activeElement;
    if (focused && el.contains(focused)) {
      // React autoFocus may already have moved focus into the new layer.
    } else if (usable(focused)) {
      return focused;
    }
    for (let i = focusHistory.length - 1; i >= 0; i--) {
      const f = focusHistory[i];
      if (usable(f) && !el.contains(f)) return f;
    }
    return lastPointerTarget.closest("button, a, input, select, textarea, [tabindex]");
  }
  for (let i = focusHistory.length - 1; i >= 0; i--) {
    const f = focusHistory[i];
    if (f instanceof HTMLElement && f.isConnected && !el.contains(f)) return f;
  }
  return document.activeElement;
}

function matchesLayer(node, selector = ALL) {
  return node.nodeType === 1 && (node.matches(selector) || Boolean(node.querySelector(selector)));
}

function update(records) {
  const removed = [];
  for (let i = stack.length - 1; i >= 0; i--) {
    if (!stack[i].isConnected) {
      removed.unshift(stack[i]);
      stack.splice(i, 1);
    }
  }
  toasts = toasts.filter((el) => el.isConnected);

  const added = [];
  const collect = (node) => {
    if (node.nodeType !== 1 || !node.isConnected) return;
    if (node.matches(ALL)) added.push(node);
    for (const child of node.querySelectorAll(ALL)) added.push(child);
  };
  if (records) {
    for (const r of records) for (const node of r.addedNodes) collect(node);
  } else {
    collect(document.body);
  }

  const newLayers = [];
  for (const el of added) {
    if (el.matches(".toast")) {
      if (!toasts.includes(el)) toasts.push(el);
      continue;
    }
    if (stack.includes(el)) continue;
    // The bot context menu lives inside its backdrop.
    if (el.matches(".conversation-context-menu") && el.parentElement?.closest(".bot-context-backdrop")) continue;
    stack.push(el);
    newLayers.push(el);
    if (kind(el) === "modal") {
      previousFocus.set(el, previousOutside(el));
      const dialog = el.matches('[role="dialog"], [role="alertdialog"]')
        ? el : el.querySelector('[role="dialog"], [role="alertdialog"]') || el.firstElementChild || el;
      dialogs.set(el, dialog);
      if (!dialog.hasAttribute("role")) dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      if (!dialog.hasAttribute("tabindex")) {
        dialog.setAttribute("tabindex", "-1");
        dialog.setAttribute("data-layer-dialog", "");
      }
    }
    el.setAttribute("data-layer", kind(el));
  }

  stack.forEach((el, i) => {
    const value = String(i);
    if (el.style.getPropertyValue("--layer-order") !== value) el.style.setProperty("--layer-order", value);
  });

  const changed = removed.length > 0 || newLayers.length > 0 || added.some((el) => el.matches(".toast"));
  if (changed || !records) syncTopLayer();
  else if (topLayer() || toasts.length) {
    // A toast can disappear; the remaining order is still valid.
  }

  updateInert();

  const addedModal = newLayers.filter((el) => kind(el) === "modal").at(-1);
  if (addedModal && addedModal === topLayer()) {
    if (!addedModal.contains(document.activeElement)) {
      dialogs.get(addedModal)?.focus({ preventScroll: true });
    }
  } else if (removed.length) {
    const restore = removed.map((el) => previousFocus.get(el)).find((el) => usable(el));
    if (restore) restore.focus({ preventScroll: true });
    else {
      const top = topLayer();
      if (top && kind(top) === "modal" && !top.contains(document.activeElement)) {
        dialogs.get(top)?.focus({ preventScroll: true });
      }
    }
  }
  lastPointerTarget = newLayers.length ? null : lastPointerTarget;
}

function closeNestedModal(el) {
  if (el.matches(".code-review-backdrop")) {
    el.querySelector("[data-review-close]")?.click();
  } else if (el.matches(".forest-bg-backdrop")) {
    el.querySelector("[data-forest-close]")?.click();
  } else if (el.matches(".ap-editor")) {
    const button = [...el.querySelectorAll(".ap-editor-head button")].find((b) => b.textContent.trim() === "关闭");
    button?.click();
  } else if (el.matches(".settings-modal-backdrop")) {
    el.querySelector(".settings-modal-close")?.click();
  } else if (el.matches(".browser-viewer-backdrop")) {
    el.querySelector('[aria-label="关闭浏览器窗口"]')?.click();
  } else if (el.matches(".search-overlay")) {
    el.click();
  } else {
    // These backdrops close when clicked directly.
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  }
}

export function installLayers() {
  if (installed || !document.body) return;
  installed = true;

  document.addEventListener("focusin", (e) => {
    const el = e.target;
    focusHistory = focusHistory.filter((x) => x !== el && x.isConnected);
    focusHistory.push(el);
    if (focusHistory.length > 30) focusHistory.shift();
  }, true);
  document.addEventListener("pointerdown", (e) => {
    const target = e.target instanceof Element ? e.target.closest("button, a, input, select, textarea, [tabindex]") : null;
    lastPointerTarget = target;
  }, true);

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    const top = topLayer();
    if (!top || stack.length < 2 || kind(top) !== "modal") return;
    // Close only the topmost nested dialog; keep the dialog or popover below it.
    e.preventDefault();
    e.stopImmediatePropagation();
    closeNestedModal(top);
  }, true);

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const top = topLayer();
    if (!top || kind(top) !== "modal") return;
    const focusable = [...top.querySelectorAll('button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]')]
      .filter((el) => !el.disabled && el.tabIndex >= 0 && !el.closest("[inert]") && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
    if (!focusable.length) {
      e.preventDefault();
      dialogs.get(top)?.focus({ preventScroll: true });
      return;
    }
    const first = focusable[0], last = focusable.at(-1);
    if (!top.contains(document.activeElement) || document.activeElement === dialogs.get(top)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  update(null);
  const observer = new MutationObserver((records) => {
    let relevant = records.some((r) => {
      for (const n of r.addedNodes) if (matchesLayer(n)) return true;
      return false;
    });
    if (!relevant) relevant = [...stack, ...toasts].some((el) => !el.isConnected);
    if (relevant) update(records);
    else if (stack.some((el) => kind(el) === "modal")) updateInert();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
