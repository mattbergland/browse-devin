(() => {
  function getPageContext() {
    const selection = window.getSelection()?.toString() || "";
    const interactiveSelectors = [
      "a[href]",
      "button",
      "input",
      "textarea",
      "select",
      '[role="button"]',
      '[role="link"]',
      "[contenteditable]",
    ];

    const elements = [];
    for (const selector of interactiveSelectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (!el.offsetParent && el.tagName !== "INPUT") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;

        const entry = {
          tag: el.tagName.toLowerCase(),
          type: el.type || undefined,
          id: el.id || undefined,
          name: el.name || undefined,
          text: (el.textContent || "").trim().slice(0, 80) || undefined,
          placeholder: el.placeholder || undefined,
          href: el.href || undefined,
          selector: buildSelector(el),
        };

        Object.keys(entry).forEach(
          (k) => entry[k] === undefined && delete entry[k]
        );
        elements.push(entry);
      }
    }

    return {
      url: location.href,
      title: document.title,
      selection,
      elements: elements.slice(0, 200),
    };
  }

  function buildSelector(el) {
    if (el.id) return `#${CSS.escape(el.id)}`;
    if (el.name) return `${el.tagName.toLowerCase()}[name="${CSS.escape(el.name)}"]`;

    const path = [];
    let current = el;
    while (current && current !== document.body) {
      let seg = current.tagName.toLowerCase();
      if (current.id) {
        path.unshift(`#${CSS.escape(current.id)}`);
        break;
      }
      const siblings = current.parentElement
        ? [...current.parentElement.children].filter(
            (s) => s.tagName === current.tagName
          )
        : [];
      if (siblings.length > 1) {
        seg += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      }
      path.unshift(seg);
      current = current.parentElement;
    }
    return path.join(" > ");
  }

  function executeAction(action) {
    const { type } = action;

    if (type === "click") {
      const el = document.querySelector(action.selector);
      if (!el) return { ok: false, error: `Element not found: ${action.selector}` };
      el.click();
      return { ok: true, action: `Clicked ${action.selector}` };
    }

    if (type === "type") {
      const el = document.querySelector(action.selector);
      if (!el) return { ok: false, error: `Element not found: ${action.selector}` };
      el.focus();
      el.value = action.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, action: `Typed into ${action.selector}` };
    }

    if (type === "select") {
      const el = document.querySelector(action.selector);
      if (!el) return { ok: false, error: `Element not found: ${action.selector}` };
      el.value = action.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, action: `Selected ${action.value} in ${action.selector}` };
    }

    if (type === "navigate") {
      window.location.href = action.url;
      return { ok: true, action: `Navigating to ${action.url}` };
    }

    if (type === "scroll") {
      const amount = action.amount || 400;
      const dir = action.direction === "up" ? -1 : 1;
      window.scrollBy({ top: dir * amount, behavior: "smooth" });
      return { ok: true, action: `Scrolled ${action.direction || "down"}` };
    }

    if (type === "wait") {
      return { ok: true, action: `Wait ${action.ms}ms` };
    }

    return { ok: false, error: `Unknown action type: ${type}` };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "GET_CONTEXT") {
      sendResponse(getPageContext());
      return true;
    }

    if (msg.type === "EXECUTE_ACTIONS") {
      const results = [];
      for (const action of msg.actions) {
        results.push(executeAction(action));
      }
      sendResponse({ results });
      return true;
    }
  });
})();
