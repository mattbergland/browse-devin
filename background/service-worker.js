const DEVIN_API_BASE = "https://api.beta.devinenterprise.com/v1";

const ACTION_SCHEMA = `Respond ONLY with a JSON object matching this schema:
{
  "actions": [
    {
      "type": "click" | "type" | "select" | "navigate" | "scroll" | "wait",
      "selector": "CSS selector (for click/type/select)",
      "value": "text to type or option value (for type/select)",
      "url": "URL (for navigate)",
      "direction": "up" | "down" (for scroll),
      "amount": number (pixels for scroll),
      "ms": number (for wait)
    }
  ],
  "explanation": "Brief description of what the actions accomplish"
}

Rules:
- Use only selectors from the provided page context.
- Keep actions minimal — only what's needed for the instruction.
- For multi-step flows, include all actions in sequence.
- Do NOT include any text outside the JSON object.`;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "RUN_INSTRUCTION") {
    handleInstruction(msg.instruction, msg.tabId).then(sendResponse);
    return true;
  }
});

async function handleInstruction(instruction, tabId) {
  const { devinApiKey } = await chrome.storage.local.get("devinApiKey");
  if (!devinApiKey) {
    return { error: "No API key configured. Click ⚙ to add your Devin API key." };
  }

  const context = await getTabContext(tabId);
  if (!context) {
    return { error: "Could not capture page context. Reload the page and try again." };
  }

  const prompt = buildPrompt(instruction, context);

  const actions = await callDevinAPI(devinApiKey, prompt);
  if (actions.error) return { error: actions.error };

  const results = await executeInTab(tabId, actions.actions);

  const log = results
    .map((r) => (r.ok ? `✓ ${r.action}` : `✗ ${r.error}`))
    .join("\n");

  return { log, explanation: actions.explanation };
}

async function getTabContext(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: "GET_CONTEXT" }, (response) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(response);
    });
  });
}

function buildPrompt(instruction, context) {
  const elementsSummary = context.elements
    .map((el) => {
      const parts = [el.tag];
      if (el.type) parts.push(`type=${el.type}`);
      if (el.text) parts.push(`"${el.text}"`);
      if (el.placeholder) parts.push(`placeholder="${el.placeholder}"`);
      if (el.href) parts.push(`href=${el.href}`);
      parts.push(`→ ${el.selector}`);
      return `  ${parts.join(" | ")}`;
    })
    .join("\n");

  return `You are a browser automation agent. Given a user's instruction and the current page context, produce browser actions.

PAGE CONTEXT:
- URL: ${context.url}
- Title: ${context.title}
${context.selection ? `- Selected text: "${context.selection}"` : ""}

INTERACTIVE ELEMENTS:
${elementsSummary}

USER INSTRUCTION: ${instruction}

${ACTION_SCHEMA}`;
}

async function callDevinAPI(apiKey, prompt) {
  try {
    const res = await fetch(`${DEVIN_API_BASE}/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prompt,
        structured_output: {
          type: "json_schema",
          json_schema: {
            name: "browser_actions",
            schema: {
              type: "object",
              properties: {
                actions: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      type: { type: "string" },
                      selector: { type: "string" },
                      value: { type: "string" },
                      url: { type: "string" },
                      direction: { type: "string" },
                      amount: { type: "number" },
                      ms: { type: "number" },
                    },
                    required: ["type"],
                  },
                },
                explanation: { type: "string" },
              },
              required: ["actions", "explanation"],
            },
          },
        },
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      return { error: `Devin API error (${res.status}): ${text}` };
    }

    const session = await res.json();
    return await pollForResult(apiKey, session.session_id);
  } catch (e) {
    return { error: `Network error: ${e.message}` };
  }
}

async function pollForResult(apiKey, sessionId) {
  const maxAttempts = 60;
  const interval = 2000;

  for (let i = 0; i < maxAttempts; i++) {
    await sleep(interval);

    const res = await fetch(`${DEVIN_API_BASE}/sessions/${sessionId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    if (!res.ok) continue;

    const data = await res.json();

    if (data.status === "finished" || data.status === "stopped") {
      if (data.structured_output) {
        return typeof data.structured_output === "string"
          ? JSON.parse(data.structured_output)
          : data.structured_output;
      }
      return { error: "Session finished but no structured output returned." };
    }

    if (data.status === "failed" || data.status === "error") {
      return { error: `Session failed: ${data.status_info || "unknown reason"}` };
    }
  }

  return { error: "Timed out waiting for Devin to respond." };
}

async function executeInTab(tabId, actions) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(
      tabId,
      { type: "EXECUTE_ACTIONS", actions },
      (response) => {
        if (chrome.runtime.lastError) {
          resolve([{ ok: false, error: chrome.runtime.lastError.message }]);
          return;
        }
        resolve(response?.results || []);
      }
    );
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
