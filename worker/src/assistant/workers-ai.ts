// --- ASSISTANT on a free Cloudflare Workers AI model ---
// Runs through the Worker's AI binding (wrangler.jsonc "ai"), so there is no
// extra account or key and nothing leaves Cloudflare. Cloudflare gives every
// account a free daily allowance; past it, the free plan answers with an
// error, which the chat shows as "used up for today".
//
// The newer models speak the OpenAI chat-completions shape (choices[0].message
// with tool_calls); some older ones answer { response, tool_calls }. Both are
// read here.
import type { AssistantModel, LoopInput, LoopResult } from './types.ts';
import { capText, STEPS_USED } from './types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyObj = Record<string, any>;

// Picked 2026-12-08 on real questions (Highland, Howard Lake, this week's
// deliveries) through /assistant/probe: Qwen 3.8 answered all correctly;
// GLM 4.7 Flash (cheaper) got Howard Lake wrong and was slower.
export const DEFAULT_WORKERS_AI_MODEL = '@cf/qwen/qwen3.8-27b';

interface Call { id: string; name: string; args: Record<string, unknown> }

function parseArgs(a: unknown): Record<string, unknown> {
  if (a && typeof a === 'object') return a as Record<string, unknown>;
  if (typeof a === 'string' && a.trim()) {
    try { const v = JSON.parse(a); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
  }
  return {};
}

// One answer from the model: its text and the tool calls it asked for.
export function readAnswer(res: AnyObj, step: number): { text: string; calls: Call[]; raw: AnyObj | null } {
  if (res && Array.isArray(res.choices) && res.choices[0]) {
    const msg = res.choices[0].message || {};
    const calls: Call[] = (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).map((c: AnyObj, i: number) => ({
      id: String(c.id || 'call_' + step + '_' + i),
      name: String((c.function && c.function.name) || c.name || ''),
      args: parseArgs(c.function ? c.function.arguments : c.arguments),
    }));
    return { text: typeof msg.content === 'string' ? msg.content : '', calls, raw: msg };
  }
  const calls: Call[] = (Array.isArray(res && res.tool_calls) ? res.tool_calls : []).map((c: AnyObj, i: number) => ({
    id: 'call_' + step + '_' + i, name: String(c.name || ''), args: parseArgs(c.arguments),
  }));
  return { text: typeof (res && res.response) === 'string' ? res.response : '', calls, raw: null };
}

export function workersAiModel(ai: Ai, modelId: string): AssistantModel {
  return {
    id: modelId,
    label: 'Free model',
    async run(input: LoopInput): Promise<LoopResult> {
      const tools = input.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
      const messages: AnyObj[] = [{ role: 'system', content: input.system + '\n\n' + input.context }];
      input.history.forEach((m) => messages.push({ role: m.role, content: m.text }));
      for (let step = 0; step <= input.maxSteps; step++) {
        const lastRound = step === input.maxSteps;
        const res = await (ai as any).run(modelId, { messages, tools, max_tokens: 2048, temperature: 0.2 });
        const ans = readAnswer(res, step);
        if (!ans.calls.length) return { text: ans.text.trim(), steps: step };
        if (lastRound) return { text: ans.text.trim() || STEPS_USED, steps: step };
        messages.push({ role: 'assistant', content: ans.text || '', tool_calls: ans.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
        for (const c of ans.calls) {
          const out = await input.exec(c.name, c.args);
          messages.push({ role: 'tool', tool_call_id: c.id, name: c.name, content: capText(out) });
        }
      }
      return { text: '', steps: input.maxSteps };
    },
  };
}
