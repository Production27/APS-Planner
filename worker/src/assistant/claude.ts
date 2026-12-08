// --- ASSISTANT on Claude (Anthropic's API) ---
// Used once the Worker has the ANTHROPIC_API_KEY secret (or ASSISTANT_PROVIDER
// = "claude"). Anthropic's official SDK, a manual tool loop: the chat needs
// its own step between a change's preview and its save (the Confirm button),
// which happens across two HTTP requests, so the loop here only ever runs the
// read tools and the previews.
//
// Claude Opus 5.5 at low effort (chat answers, not deep work), with the
// server-side refusal fallback on ("default" routing) so a declined request is
// retried on another model inside the same call.
import Anthropic from '@anthropic-ai/sdk';
import type { AssistantModel, LoopInput, LoopResult } from './types.ts';
import { capText, STEPS_USED } from './types.ts';

export const CLAUDE_MODEL = 'claude-opus-5-5';

export function claudeModel(apiKey: string): AssistantModel {
  const client = new Anthropic({ apiKey });
  return {
    id: CLAUDE_MODEL,
    label: 'Claude',
    async run(input: LoopInput): Promise<LoopResult> {
      const tools: Anthropic.Beta.BetaTool[] = input.tools.map((t) => ({
        name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
      }));
      const messages: Anthropic.Beta.BetaMessageParam[] = input.history.map((m) => ({ role: m.role, content: m.text }));
      for (let step = 0; step <= input.maxSteps; step++) {
        const response = await client.beta.messages.create({
          model: CLAUDE_MODEL,
          max_tokens: 16000,
          // The fixed instructions first and cached; the per-request context after.
          system: [
            { type: 'text', text: input.system, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: input.context },
          ],
          tools,
          messages,
          output_config: { effort: 'low' },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        });
        if (response.stop_reason === 'refusal') {
          return { text: 'Sorry, I can\'t help with that one.', steps: step };
        }
        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
          .map((b) => b.text).join('\n').trim();
        if (response.stop_reason === 'pause_turn') {
          messages.push({ role: 'assistant', content: response.content });
          continue;
        }
        if (response.stop_reason !== 'tool_use') return { text, steps: step };
        if (step === input.maxSteps) return { text: text || STEPS_USED, steps: step };
        // The whole assistant turn goes back unchanged (thinking blocks included).
        messages.push({ role: 'assistant', content: response.content });
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const block of response.content) {
          if (block.type !== 'tool_use') continue;
          const args = block.input && typeof block.input === 'object' ? (block.input as Record<string, unknown>) : {};
          const out = await input.exec(block.name, args);
          results.push({ type: 'tool_result', tool_use_id: block.id, content: capText(out) });
        }
        messages.push({ role: 'user', content: results });
      }
      return { text: '', steps: input.maxSteps };
    },
  };
}
