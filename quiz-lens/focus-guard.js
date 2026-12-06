(() => {
  'use strict';
  let enabled = false;
  let guarding = false;
  const hostname = String(location?.hostname || "").toLowerCase();
  const focusGuardExcluded = hostname === "courses.ut.edu.vn" ||
    ["azota.vn", "wayground.com", "quizizz.com"].some(domain => hostname === domain || hostname.endsWith("." + domain));
  const originals = new Map();
  const handlers = [];
  const overrides = {
    hidden: { get: () => false },
    visibilityState: { get: () => 'visible' },
    webkitHidden: { get: () => false },
    webkitVisibilityState: { get: () => 'visible' },
    hasFocus: { value: () => true, writable: false }
  };
  const guardedEvents = ['visibilitychange', 'webkitvisibilitychange', 'blur', 'focusout', 'mouseleave', 'pagehide', 'freeze'];

  function restore() {
    guarding = false;
    for (const [name, descriptor] of originals) {
      try {
        if (descriptor) Object.defineProperty(document, name, descriptor);
        else delete document[name];
      } catch { /* Keep restoring other properties if the page changed a descriptor. */ }
    }
    originals.clear();
    for (const entry of handlers) {
      try {
        if (entry.original) Object.defineProperty(entry.target, entry.name, entry.original);
        else delete entry.target[entry.name];
        if (entry.assigned) Reflect.set(entry.target, entry.name, entry.value);
      } catch { /* Restore the other handlers even if a page made one nonconfigurable. */ }
    }
    handlers.length = 0;
  }

  function protect() {
    if (!enabled) return restore();
    if (!guarding) {
      for (const [name, descriptor] of Object.entries(overrides)) {
        const original = Object.getOwnPropertyDescriptor(document, name);
        if (original && !original.configurable) continue;
        try {
          Object.defineProperty(document, name, { ...descriptor, configurable: true });
          originals.set(name, original);
        } catch { /* Leave properties that the browser does not allow to override. */ }
      }
      for (const target of [window, document]) {
        for (const eventName of guardedEvents) {
          const name = 'on' + eventName;
          const original = Object.getOwnPropertyDescriptor(target, name);
          if (original && !original.configurable) continue;
          const entry = { target, name, original, assigned: false, value: undefined };
          try {
            Object.defineProperty(target, name, {
              configurable: true,
              enumerable: original?.enumerable ?? false,
              get: () => null,
              set(value) { entry.value = value; entry.assigned = true; }
            });
            handlers.push(entry);
          } catch { /* Capture-phase suppression still covers native event dispatch. */ }
        }
      }
      guarding = true;
    }
  }

  function suppress(event) {
    if (!enabled || !guarding) return;
    event.stopImmediatePropagation();
  }

  for (const target of [window, document]) {
    for (const eventName of guardedEvents) target.addEventListener(eventName, suppress, true);
  }

  document.addEventListener('focus-guard-config', event => {
    const detail = event.detail;
    if (!detail || typeof detail.enabled !== 'boolean') return;
    if (focusGuardExcluded) { enabled = false; restore(); return; }
    enabled = detail.enabled;
    if (enabled) protect();
    else restore();
  }, true);
})();
