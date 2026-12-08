// --- ASSISTANT: the shapes shared by the chat service and the models behind it ---
// The chat built into the app (worker/src/assistant/chat.ts) can run on more
// than one model: a free Cloudflare Workers AI model (workers-ai.ts) or Claude
// through Anthropic's API (claude.ts). Each runs its own tool loop in its own
// message format; this file is the small common ground between them.

export interface ChatTurn { role: 'user' | 'assistant'; text: string }

export interface AssistantTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface LoopInput {
  system: string;          // instructions that never change (cache-friendly)
  context: string;         // today's date, who is asking, what they have open
  history: ChatTurn[];     // the conversation so far, ending with the user's question
  tools: AssistantTool[];
  exec(name: string, args: Record<string, unknown>): Promise<string>;
  maxSteps: number;        // most tool rounds in one reply
}

export interface LoopResult { text: string; steps: number }

export interface AssistantModel {
  id: string;      // e.g. "@cf/zai-org/glm-4.7-flash" or "claude-opus-5-5"
  label: string;   // shown in the panel, e.g. "Free model" or "Claude"
  run(input: LoopInput): Promise<LoopResult>;
}

export const STEPS_USED = 'That took more look-ups than I\'m allowed in one answer. Try asking a narrower question.';

// A tool result handed back to a model is capped, so one big answer can't
// crowd out the conversation.
export const MAX_TOOL_RESULT = 12000;
export function capText(t: string, max = MAX_TOOL_RESULT): string {
  return t.length > max ? t.slice(0, max) + '\n[cut off: ' + (t.length - max) + ' more characters]' : t;
}
