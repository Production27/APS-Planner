# The assistant built into TeamSync

The sparkle button in the top bar opens a chat panel. Ask about any job in plain words ("Where is Highland at?",
"What is delivering this week?", "Push the 4 F1 delivery to Jan 4"). It knows which project and job you have open.

Code: `src/app/assistant.ts` (panel), `worker/src/assistant/` (server). Tests: `worker/src/assistant.test.mjs`,
`tests/unit-assistant.spec.js`.

## How it works

- `POST /assistant/chat` `{token, messages, context}` checks the session token like every app request, then runs a tool
  loop on the model with the **Claude connector's own tools** (`worker/src/mcp/tools.ts`), as the signed-in person with
  exactly their role and visibility.
- **It never saves by itself.** A change tool (move dates, notes, comments, new job) always runs as a preview
  (`dryRun`). The preview comes back as a card with Confirm / Cancel. Confirm calls `POST /assistant/confirm`, which
  saves it through the same path as any edit; the activity log and comments say "via Assistant".
- Conversations stay in the browser tab (sessionStorage); the server keeps nothing but a per-person daily count.
- Limits: `ASSISTANT_DAILY_LIMIT` questions per person per day (default 60), 6 tool rounds per answer, 3 changes per
  answer, the last 24 messages.

It answers bunk, yard and truck questions too ("Which bunk is 3I-45 in?", "What's on truck 2 for Howard Lake?") from
the plans Bunk Organizer sends (`bunk_plan`, see `docs/claude-connector.md`).

## Which AI answers

| Setting (Worker) | Model |
|---|---|
| nothing set (today) | Cloudflare Workers AI, free daily allowance: `@cf/qwen/qwen3.8-27b` (`ASSISTANT_MODEL` overrides) |
| `ANTHROPIC_API_KEY` secret set | Claude (`claude-opus-5-5`, low effort, server-side refusal fallback "default"), Anthropic SDK |
| `ASSISTANT_PROVIDER` = `claude` / `workers-ai` | forces one or the other |

Qwen 3.8 was picked on 2026-12-08 against GLM 4.7 Flash, Gemma 4, Mistral Small 3.1 (and DeepSeek, which needs the
paid Workers plan) on real questions; only Qwen got every answer right. The free allowance is shared by the whole
account and resets daily; when it runs out the panel says so.

`POST /assistant/probe` (Bearer `HUB_SYNC_TOKEN`, read tools only, as a project admin) runs one question without a
login, for trying models: `{"question": "...", "model": "@cf/..."}`.
