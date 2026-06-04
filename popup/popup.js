const settingsBtn = document.getElementById("settings-btn");
const settingsPanel = document.getElementById("settings-panel");
const apiKeyInput = document.getElementById("api-key-input");
const saveKeyBtn = document.getElementById("save-key-btn");
const instruction = document.getElementById("instruction");
const runBtn = document.getElementById("run-btn");
const statusPanel = document.getElementById("status-panel");
const statusText = document.getElementById("status-text");
const actionLog = document.getElementById("action-log");

settingsBtn.addEventListener("click", () => {
  settingsPanel.classList.toggle("hidden");
});

saveKeyBtn.addEventListener("click", async () => {
  const key = apiKeyInput.value.trim();
  if (!key) return;
  await chrome.storage.local.set({ devinApiKey: key });
  apiKeyInput.value = "";
  settingsPanel.classList.add("hidden");
  setStatus("API key saved.");
});

runBtn.addEventListener("click", async () => {
  const text = instruction.value.trim();
  if (!text) return;

  runBtn.disabled = true;
  setStatus("Capturing page context...");
  showStatus();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  chrome.runtime.sendMessage(
    { type: "RUN_INSTRUCTION", instruction: text, tabId: tab.id },
    (response) => {
      if (response?.error) {
        setStatus(`Error: ${response.error}`);
        runBtn.disabled = false;
        return;
      }
      setStatus("Done.");
      if (response?.log) {
        actionLog.textContent = response.log;
      }
      runBtn.disabled = false;
    }
  );
});

function setStatus(msg) {
  statusText.textContent = msg;
}

function showStatus() {
  statusPanel.classList.remove("hidden");
  actionLog.textContent = "";
}

chrome.storage.local.get("devinApiKey", ({ devinApiKey }) => {
  if (!devinApiKey) {
    settingsPanel.classList.remove("hidden");
  }
});
