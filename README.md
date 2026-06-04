# Devin Pilot — Chrome Extension

A Chrome extension that lets Devin control your browser on your behalf. Give natural-language instructions, and Devin figures out what to click, type, and navigate.

## How it works

1. You type an instruction (e.g., "Fill out the signup form with test data")
2. The extension captures the current page's interactive elements
3. It sends the context + instruction to the Devin API
4. Devin responds with structured browser actions (click, type, select, etc.)
5. The extension executes those actions in your tab

## Install (developer mode)

1. Open `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked**
4. Select this `extensions/devin-pilot/` directory

## Setup

1. Click the extension icon in your toolbar
2. Click ⚙ to open settings
3. Paste your Devin API key (get one from your [Devin settings](https://app.devin.ai/settings))
4. Close settings — you're ready to go

## Usage

1. Navigate to any page
2. Click the Devin Pilot icon
3. Type what you want done (e.g., "Click the login button", "Fill email with test@example.com")
4. Click **Run**
5. Watch the actions execute

## Supported actions

| Action     | What it does                          |
| ---------- | ------------------------------------- |
| `click`    | Clicks an element by CSS selector     |
| `type`     | Types text into an input/textarea     |
| `select`   | Picks an option in a `<select>`       |
| `navigate` | Goes to a URL                         |
| `scroll`   | Scrolls up/down by pixel amount       |
| `wait`     | Pauses between actions                |

## Architecture

```
popup/          → Extension popup UI (instruction input)
content/        → Content script (DOM capture + action execution)
background/     → Service worker (Devin API calls + orchestration)
icons/          → Extension icons
manifest.json   → Chrome extension manifest (v3)
```

## Limitations (v0.1)

- Creates a full Devin session per instruction (latency ~30-60s for first response)
- Single-turn only — no multi-step conversation yet
- No screenshot/vision support — relies on DOM element list
- Actions execute synchronously without waiting for page navigation between steps

## Future ideas

- Direct LLM call mode (faster, no session overhead) for simple actions
- Multi-step flows with page re-capture between steps
- Screenshot capture for vision-based element targeting
- Right-click context menu integration
- Conversation mode for iterative refinement
