"""Devin Pilot relay.

Serves the install page + controller popup and proxies requests to the Devin
API. The API key is supplied by the controller page on each request and is
never persisted server-side.
"""
from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse
from pydantic import BaseModel

APP_DIR = Path(__file__).parent
TEMPLATES = APP_DIR / "templates"
DEFAULT_DEVIN_API_BASE = "https://api.devin.ai/v1"

ACTION_SCHEMA = """Respond ONLY with a JSON object matching this schema:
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
- Do NOT include any text outside the JSON object."""

STRUCTURED_OUTPUT = {
    "type": "json_schema",
    "json_schema": {
        "name": "browser_actions",
        "schema": {
            "type": "object",
            "properties": {
                "actions": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "type": {"type": "string"},
                            "selector": {"type": "string"},
                            "value": {"type": "string"},
                            "url": {"type": "string"},
                            "direction": {"type": "string"},
                            "amount": {"type": "number"},
                            "ms": {"type": "number"},
                        },
                        "required": ["type"],
                    },
                },
                "explanation": {"type": "string"},
            },
            "required": ["actions", "explanation"],
        },
    },
}

app = FastAPI(title="Devin Pilot Relay")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _build_prompt(instruction: str, context: dict[str, Any]) -> str:
    lines = []
    for el in context.get("elements", []):
        parts = [el.get("tag", "")]
        if el.get("type"):
            parts.append(f"type={el['type']}")
        if el.get("text"):
            parts.append(f"\"{el['text']}\"")
        if el.get("placeholder"):
            parts.append(f"placeholder=\"{el['placeholder']}\"")
        if el.get("href"):
            parts.append(f"href={el['href']}")
        parts.append(f"→ {el.get('selector', '')}")
        lines.append("  " + " | ".join(p for p in parts if p))
    elements_summary = "\n".join(lines)
    selection = context.get("selection")
    selection_line = f'- Selected text: "{selection}"\n' if selection else ""
    return (
        "You are a browser automation agent. Given a user's instruction and the "
        "current page context, produce browser actions.\n\n"
        "PAGE CONTEXT:\n"
        f"- URL: {context.get('url', '')}\n"
        f"- Title: {context.get('title', '')}\n"
        f"{selection_line}\n"
        "INTERACTIVE ELEMENTS:\n"
        f"{elements_summary}\n\n"
        f"USER INSTRUCTION: {instruction}\n\n"
        f"{ACTION_SCHEMA}"
    )


DEMO_KEY = "DEMO"
DEMO_PREFIX = "DEMO:"


def _demo_actions(context: dict[str, Any]) -> dict[str, Any]:
    """Deterministic, no-network actions so the pipeline can be tried instantly."""
    actions: list[dict[str, Any]] = []
    text_types = {"text", "email", "search", "url", "tel", "password", None}
    for el in context.get("elements", []):
        tag = el.get("tag")
        if tag == "textarea" or (tag == "input" and el.get("type") in text_types):
            actions.append(
                {"type": "type", "selector": el.get("selector"), "value": "Devin Pilot test ✅"}
            )
            break
    for el in context.get("elements", []):
        if el.get("tag") == "button" or el.get("type") == "submit":
            actions.append({"type": "click", "selector": el.get("selector")})
            break
    if not actions:
        actions.append({"type": "scroll", "direction": "down", "amount": 500})
    return {
        "actions": actions,
        "explanation": "Demo mode: filled the first text field and clicked the first button (no Devin call).",
    }


def _api_base(raw: str | None) -> str:
    base = (raw or DEFAULT_DEVIN_API_BASE).strip().rstrip("/")
    return base or DEFAULT_DEVIN_API_BASE


class SessionRequest(BaseModel):
    instruction: str
    context: dict[str, Any]
    apiKey: str
    apiBase: str | None = None


class ResultRequest(BaseModel):
    session_id: str
    apiKey: str
    apiBase: str | None = None


@app.post("/api/session")
async def create_session(req: SessionRequest) -> JSONResponse:
    if not req.apiKey.strip():
        return JSONResponse({"error": "Missing Devin API key."}, status_code=400)
    if not req.instruction.strip():
        return JSONResponse({"error": "Missing instruction."}, status_code=400)

    if req.apiKey.strip() == DEMO_KEY:
        encoded = base64.urlsafe_b64encode(
            json.dumps(_demo_actions(req.context)).encode()
        ).decode()
        return JSONResponse({"session_id": DEMO_PREFIX + encoded})

    prompt = _build_prompt(req.instruction, req.context)
    base = _api_base(req.apiBase)
    payload = {"prompt": prompt, "structured_output": STRUCTURED_OUTPUT}
    headers = {
        "Authorization": f"Bearer {req.apiKey.strip()}",
        "Content-Type": "application/json",
    }
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            res = await client.post(f"{base}/sessions", json=payload, headers=headers)
    except httpx.HTTPError as exc:
        return JSONResponse({"error": f"Network error: {exc}"}, status_code=502)

    if res.status_code >= 400:
        return JSONResponse(
            {"error": f"Devin API error ({res.status_code}): {res.text[:500]}"},
            status_code=502,
        )
    data = res.json()
    session_id = data.get("session_id") or data.get("id")
    if not session_id:
        return JSONResponse(
            {"error": f"Unexpected response from Devin: {json.dumps(data)[:300]}"},
            status_code=502,
        )
    return JSONResponse({"session_id": session_id})


@app.post("/api/result")
async def get_result(req: ResultRequest) -> JSONResponse:
    if req.session_id.startswith(DEMO_PREFIX):
        try:
            decoded = json.loads(
                base64.urlsafe_b64decode(req.session_id[len(DEMO_PREFIX):].encode())
            )
        except (ValueError, json.JSONDecodeError):
            return JSONResponse({"status": "error", "error": "Bad demo payload."})
        return JSONResponse(
            {"status": "done", "actions": decoded.get("actions", []), "explanation": decoded.get("explanation", "")}
        )

    base = _api_base(req.apiBase)
    headers = {"Authorization": f"Bearer {req.apiKey.strip()}"}
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            res = await client.get(
                f"{base}/sessions/{req.session_id}", headers=headers
            )
    except httpx.HTTPError as exc:
        return JSONResponse({"status": "running", "note": f"poll error: {exc}"})

    if res.status_code >= 400:
        # Transient errors during polling shouldn't kill the run.
        return JSONResponse({"status": "running", "note": f"poll {res.status_code}"})

    data = res.json()
    status = data.get("status_enum") or data.get("status") or "running"

    if status in ("finished", "stopped", "completed", "blocked"):
        out = data.get("structured_output")
        if out is None:
            return JSONResponse(
                {"status": "error", "error": "Session finished but no structured output returned."}
            )
        if isinstance(out, str):
            try:
                out = json.loads(out)
            except json.JSONDecodeError:
                return JSONResponse(
                    {"status": "error", "error": "Could not parse structured output."}
                )
        return JSONResponse(
            {
                "status": "done",
                "actions": out.get("actions", []),
                "explanation": out.get("explanation", ""),
            }
        )

    if status in ("failed", "error", "expired"):
        return JSONResponse(
            {
                "status": "error",
                "error": f"Session {status}: {data.get('status_info') or 'unknown reason'}",
            }
        )

    return JSONResponse({"status": "running", "devin_status": status})


def _render(name: str, base_url: str) -> str:
    text = (TEMPLATES / name).read_text(encoding="utf-8")
    return text.replace("__RELAY__", base_url)


def _relay_base(request: Request) -> str:
    return str(request.base_url).rstrip("/")


@app.get("/", response_class=HTMLResponse)
async def install_page(request: Request) -> HTMLResponse:
    base = _relay_base(request)
    bookmarklet = (APP_DIR / "bookmarklet.js").read_text(encoding="utf-8")
    bookmarklet = bookmarklet.replace("__RELAY__", base)
    href = "javascript:" + _encode_bookmarklet(bookmarklet)
    html = _render("install.html", base).replace("__BOOKMARKLET_HREF__", _attr_escape(href))
    return HTMLResponse(html)


@app.get("/controller", response_class=HTMLResponse)
async def controller_page(request: Request) -> HTMLResponse:
    return HTMLResponse(_render("controller.html", _relay_base(request)))


@app.get("/bookmarklet.js", response_class=PlainTextResponse)
async def bookmarklet_source(request: Request) -> PlainTextResponse:
    base = _relay_base(request)
    src = (APP_DIR / "bookmarklet.js").read_text(encoding="utf-8").replace("__RELAY__", base)
    return PlainTextResponse(src, media_type="application/javascript")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


def _encode_bookmarklet(code: str) -> str:
    """Percent-encode like JS encodeURIComponent so the javascript: URL is safe."""
    from urllib.parse import quote

    return quote(code, safe="!~*'()-_.")


def _attr_escape(value: str) -> str:
    return value.replace("&", "&amp;").replace('"', "&quot;")
