# AI Usage Disclosure

This document outlines how AI coding assistance was used to build and refine this PDF CV reviewer application.

## Tool Used
- **Google AI Studio Build (Gemini assistant)** — used to scaffold the TypeScript/React/Express architecture, generate modular server and UI components, and write the automated prompt-injection test suite.

## Areas Assisted by AI
- **Backend PDF Extraction (`server/pdfExtractor.ts`)**: Checking `%PDF-` magic bytes, extracting text via `unpdf`, and mapping unreadable/encrypted/scanned PDF failures to clear user-facing errors.
- **Session Lifecycle (`server/sessionStore.ts`)**: Implementing an in-memory session map with a 30-minute TTL, periodic sweep timer (`.unref()`), and immediate deletion endpoints (`DELETE /api/session/:id` and `POST /api/session/:id/delete` for `navigator.sendBeacon`).
- **Prompt-Injection Guardrails (`server/promptGuard.ts`)**: Detecting injection signals, stripping control characters, neutralizing spoofed XML delimiter tags, fencing untrusted CV and job description text inside `<untrusted_cv_data>` / `<untrusted_job_description>` boundaries, and normalizing structured JSON review output.
- **Multi-Provider Free-Tier Orchestration (`server/aiProviders.ts`)**: Calling Gemini (`gemini-helium`) via `@google/genai` on the server with `store: false`, `AbortController` timeouts, backoff retries, and optional fallback to Groq or OpenRouter free models.
- **Frontend UI (`src/components/*`, `src/App.tsx`)**: Building the responsive `360px`-to-desktop layout, drag-and-drop PDF uploader with progress indicator, structured review cards with per-bullet copy buttons, Markdown/PDF export, token usage bar, and streaming follow-up chat with pauseable auto-scroll, stop button, and in-context retry.
- **Automated Tests (`tests/prompt-injection.test.ts`)**: Writing Node test runner assertions for injection detection, delimiter neutralization, prompt isolation, schema normalization, TTL expiration/deletion, and PDF error handling.

## Example Where AI Output Was Rejected and Fixed
1. **Storing CV reviews in `localStorage`:** The initial generated prototype saved review history and extracted text snippets in browser `localStorage`. That conflicted with the strict privacy and retention requirement (*"tell the user how long their CV is kept, and delete it when they start over or close the chat"*). It was replaced with an **in-memory server-only session store** (`server/sessionStore.ts`) with a visible 30-minute TTL, immediate `DELETE` on **Start Over**, and `navigator.sendBeacon` deletion on tab close (`pagehide`).
2. **Splicing fallback providers mid-stream:** Rather than retrying a second AI provider after partial text had already been streamed to the client (which would produce garbled mixed answers), `streamChatReply` tracks `emittedAny` and only falls back before the first text chunk reaches the browser.
3. **Trusting raw AI JSON enums:** `normalizeReviewOutput` explicitly validates verdict labels, fix priorities, and array lengths (capping to 3 strengths, 3 fixes, and up to 3 rewritten bullets) so unexpected model output cannot break the UI.
4. **Premature SSE abort in Express on Node 22:** Initial chat code listened to `req.on('close')`, which in Node 18+ fires immediately after `express.json()` finishes reading the POST body — silently cancelling streams before the first token. Switched to `res.on('close')` guarded by `!res.writableEnded`, added `X-Accel-Buffering: no`, and added keepalive comments.
5. **Model latency and empty streaming deltas:** Live testing showed `gemini-helium` took ~77s and yielded only `interaction.created` without text deltas when streamed. Switching primary interactive review and streaming chat to `gemini-3.5-flash-lite` reduced response time to ~0.5s–4s with real `step.delta` streaming and real token `usage` counts, keeping `gemini-helium` as a non-streaming review fallback.
