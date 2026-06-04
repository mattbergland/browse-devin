/*
 * Devin Pilot — bookmarklet edition.
 *
 * Runs on the page you're currently viewing (including internal/logged-in
 * tools where you cannot install a Chrome extension). It does only three
 * CSP-safe things on that page:
 *   1. reads the interactive elements,
 *   2. opens a small "controller" popup hosted on the relay origin, and
 *   3. executes the actions the controller sends back.
 *
 * All network calls to the Devin API happen from the controller popup (the
 * relay's own origin), NOT from this page — so a strict Content-Security-Policy
 * on the internal tool can't block them.
 *
 * The string __RELAY__ is replaced with the deployed relay base URL when the
 * install page is served.
 */
(function () {
  var RELAY = "__RELAY__".replace(/\/$/, "");
  var RELAY_ORIGIN = (function () {
    try {
      return new URL(RELAY).origin;
    } catch (e) {
      return RELAY;
    }
  })();

  // If a pilot popup is already open from a previous click, just refocus it
  // and resend fresh context instead of opening a second window.
  if (window.__devinPilot && window.__devinPilot.popup && !window.__devinPilot.popup.closed) {
    try {
      window.__devinPilot.popup.focus();
      window.__devinPilot.send("context", capture());
    } catch (e) {}
    return;
  }

  function buildSelector(el) {
    if (el.id) return "#" + CSS.escape(el.id);
    if (el.name)
      return el.tagName.toLowerCase() + '[name="' + CSS.escape(el.name) + '"]';
    var path = [];
    var current = el;
    while (current && current !== document.body) {
      var seg = current.tagName.toLowerCase();
      if (current.id) {
        path.unshift("#" + CSS.escape(current.id));
        break;
      }
      var siblings = current.parentElement
        ? Array.prototype.filter.call(
            current.parentElement.children,
            function (s) {
              return s.tagName === current.tagName;
            }
          )
        : [];
      if (siblings.length > 1)
        seg += ":nth-of-type(" + (siblings.indexOf(current) + 1) + ")";
      path.unshift(seg);
      current = current.parentElement;
    }
    return path.join(" > ");
  }

  function capture() {
    var selection = (window.getSelection && window.getSelection().toString()) || "";
    var selectors = [
      "a[href]",
      "button",
      "input",
      "textarea",
      "select",
      '[role="button"]',
      '[role="link"]',
      "[contenteditable]",
    ];
    var elements = [];
    selectors.forEach(function (selector) {
      document.querySelectorAll(selector).forEach(function (el) {
        if (!el.offsetParent && el.tagName !== "INPUT") return;
        var rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        var entry = {
          tag: el.tagName.toLowerCase(),
          type: el.type || undefined,
          id: el.id || undefined,
          name: el.name || undefined,
          text: ((el.textContent || "").trim().slice(0, 80)) || undefined,
          placeholder: el.placeholder || undefined,
          href: el.href || undefined,
          selector: buildSelector(el),
        };
        Object.keys(entry).forEach(function (k) {
          if (entry[k] === undefined) delete entry[k];
        });
        elements.push(entry);
      });
    });
    return {
      url: location.href,
      title: document.title,
      selection: selection,
      elements: elements.slice(0, 200),
    };
  }

  function sleep(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  function executeOne(action) {
    var type = action.type;
    if (type === "click") {
      var el = document.querySelector(action.selector);
      if (!el) return { ok: false, error: "Element not found: " + action.selector };
      el.click();
      return { ok: true, action: "Clicked " + action.selector };
    }
    if (type === "type") {
      var t = document.querySelector(action.selector);
      if (!t) return { ok: false, error: "Element not found: " + action.selector };
      t.focus();
      if (t.isContentEditable) {
        t.textContent = action.value;
      } else {
        t.value = action.value;
      }
      t.dispatchEvent(new Event("input", { bubbles: true }));
      t.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, action: "Typed into " + action.selector };
    }
    if (type === "select") {
      var s = document.querySelector(action.selector);
      if (!s) return { ok: false, error: "Element not found: " + action.selector };
      s.value = action.value;
      s.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, action: "Selected " + action.value + " in " + action.selector };
    }
    if (type === "navigate") {
      window.location.href = action.url;
      return { ok: true, action: "Navigating to " + action.url };
    }
    if (type === "scroll") {
      var amount = action.amount || 400;
      var dir = action.direction === "up" ? -1 : 1;
      window.scrollBy({ top: dir * amount, behavior: "smooth" });
      return { ok: true, action: "Scrolled " + (action.direction || "down") };
    }
    if (type === "wait") {
      return { ok: true, action: "Wait " + (action.ms || 0) + "ms" };
    }
    return { ok: false, error: "Unknown action type: " + type };
  }

  async function executeAll(actions) {
    var results = [];
    for (var i = 0; i < actions.length; i++) {
      var action = actions[i];
      try {
        var r = executeOne(action);
        results.push(r);
        // Highlight is skipped to stay CSP-safe; small pause for visibility.
        if (action.type === "wait" && action.ms) {
          await sleep(action.ms);
        } else {
          await sleep(350);
        }
        if (action.type === "navigate") break; // page is about to unload
      } catch (e) {
        results.push({ ok: false, error: String(e && e.message ? e.message : e) });
      }
    }
    return results;
  }

  var popup = window.open(
    RELAY + "/controller",
    "devinPilot",
    "width=440,height=680,resizable=yes,scrollbars=yes"
  );
  if (!popup) {
    alert(
      "Devin Pilot could not open its window — please allow pop-ups for this page and click the bookmark again."
    );
    return;
  }

  function send(kind, payload) {
    try {
      popup.postMessage(
        { source: "devin-pilot", kind: kind, payload: payload },
        RELAY_ORIGIN
      );
    } catch (e) {}
  }

  window.__devinPilot = { popup: popup, send: send };

  window.addEventListener("message", async function (event) {
    if (event.origin !== RELAY_ORIGIN) return;
    var data = event.data || {};
    if (data.source !== "devin-pilot-controller") return;
    if (data.kind === "ready" || data.kind === "recapture") {
      send("context", capture());
    } else if (data.kind === "run") {
      var actions = (data.payload && data.payload.actions) || [];
      var results = await executeAll(actions);
      send("results", results);
    }
  });
})();
