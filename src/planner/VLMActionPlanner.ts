import type { ActionPrimitive, KeyModifier, MouseButton } from '../types/action.ts';
import { parseLaunchInput } from './LaunchTool.ts';
import { type IActionPlanner, type PlannerDecision, type PlannerObservation, PlannerError } from './IActionPlanner.ts';
import { extractJsonObject, postJson, type HttpOptions } from './ModelHttp.ts';
import { reportsCost, UsageRecorder, type ModelUsage } from './UsageMeter.ts';
import { splitCombo } from '../os/native/KeyMap.ts';
import { cutOffMessage, DEFAULT_MAX_OUTPUT_TOKENS, wasCutOff } from './OutputTokens.ts';

export interface VLMActionPlannerConfig extends HttpOptions {
  /** 'anthropic' uses the Messages API; every other provider uses an OpenAI-compatible /chat/completions endpoint. */
  provider: string;
  apiKey?: string;
  /** Full endpoint URL (…/chat/completions or …/v1/messages). */
  baseUrl: string;
  model: string;
  extraHeaders?: Record<string, string>;
  maxActionsPerStep?: number;
  temperature?: number;
  /** max_tokens per reply (MCCA_MAX_OUTPUT_TOKENS, default 4096). */
  maxOutputTokens?: number;
}

const SYSTEM_PROMPT = `You are MCCA, an agent that operates a real computer through mouse and keyboard to reach the user's goal.
You get a screenshot of the whole screen after every step. Coordinates are pixels in that screenshot (origin top-left).
Reply with ONE JSON object and nothing else:
{
  "reasoning": "what you see and why you act (short)",
  "status": "continue" | "done" | "fail",
  "summary": "required when status is done or fail: what was achieved or why it is impossible",
  "target": "label of the UI element you act on (optional)",
  "actions": [ ... up to 5 actions, executed in order ... ]
}
Actions:
  {"type":"click","x":X,"y":Y,"button":"left"|"right"|"middle","count":1|2|3}
  {"type":"move","x":X,"y":Y}
  {"type":"drag","fromX":X1,"fromY":Y1,"toX":X2,"toY":Y2}
  {"type":"scroll","x":X,"y":Y,"dy":LINES,"dx":LINES}   (dy > 0 scrolls down)
  {"type":"type","text":"text to type"}
  {"type":"key","key":"enter" | "ctrl+s" | "alt+f4" | "escape" | ...}
  {"type":"wait","ms":MILLISECONDS}
  {"type":"launch","app":"program name","args":["optional"]}   start an application by its program name
      (e.g. "xcalc", "gnome-calculator", "libreoffice", "notepad", "Calculator"); no paths, no shell commands.
      Use it when the app is not visible and there is no launcher; then wait for its window. May need operator approval.
Rules:
- Only declare "done" after the screenshot confirms the goal is complete.
- Declare "fail" if the goal is impossible, unsafe, or needs information you do not have. Never guess passwords.
- Prefer keyboard shortcuts when reliable. Act on what is visible; after actions you get a fresh screenshot.
- Never run destructive operations (deleting data, payments, sending messages) unless the goal explicitly asks for it.`;

/**
 * Generic vision-model planner: sends the current screenshot plus the goal and recent history
 * to any vision-capable chat model and parses JSON actions from the reply.
 * Works with OpenRouter, OpenAI, Anthropic, Gemini (OpenAI-compatible), Ollama, LM Studio, vLLM, …
 */
export class VLMActionPlanner implements IActionPlanner {
  private readonly usage = new UsageRecorder();
  public get reportsCost(): boolean {
    return reportsCost(this.cfg.baseUrl);
  }
  public readonly needsImage = true;
  public readonly name: string;
  private cfg: VLMActionPlannerConfig;

  constructor(cfg: VLMActionPlannerConfig) {
    this.cfg = cfg;
    this.name = `vision-json (${cfg.provider}/${cfg.model})`;
  }

  public reset(): void {}

  private userText(obs: PlannerObservation): string {
    const lines = [`Goal: ${obs.goal}`, `Step ${obs.step} of at most ${obs.maxSteps}. Screenshot size: ${obs.width}x${obs.height}.`];
    lines.push(`Focused window: "${obs.window.title}" (${obs.window.processName || obs.window.ownerProcess}).`);
    if (obs.platform) lines.push(`Operating system: ${obs.platform}.`);
    if (obs.parameters && Object.keys(obs.parameters).length) lines.push(`Parameters: ${JSON.stringify(obs.parameters)}`);
    const recent = obs.history.slice(-8);
    if (recent.length) {
      lines.push('Previous steps:');
      for (const h of recent) {
        const outs = h.outcomes.map((o) => `${o.action.type}:${o.status}${o.detail ? ` (${o.detail})` : ''}`).join(', ');
        lines.push(`  ${h.step}. ${h.reasoning || ''} -> ${outs}`);
      }
    }
    return lines.join('\n');
  }

  public drainUsage(): Array<ModelUsage | null> {
    return this.usage.drain();
  }

  public async decide(obs: PlannerObservation): Promise<PlannerDecision> {
    if (!obs.mimeType.startsWith('image/')) {
      throw new PlannerError('The vision planner needs a real screenshot; simulated desktops only work with the scripted demo planner.');
    }
    const b64 = obs.screenshot.toString('base64');
    const reply = this.cfg.provider === 'anthropic' ? await this.callAnthropic(obs, b64) : await this.callChat(obs, b64);
    try {
      return VLMActionPlanner.parseReply(reply.text, this.cfg.maxActionsPerStep ?? 5);
    } catch (err) {
      // A reply that stopped at the output limit is usually unparseable JSON: say why instead of "unterminated JSON".
      if (reply.cutOff) throw new PlannerError(cutOffMessage(this.maxOutputTokens, reply.data, true));
      throw err;
    }
  }

  public get maxOutputTokens(): number {
    return this.cfg.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
  }

  private async callChat(obs: PlannerObservation, b64: string): Promise<{ text: string; cutOff: boolean; data: any }> {
    const headers: Record<string, string> = { ...(this.cfg.extraHeaders || {}) };
    if (this.cfg.apiKey) headers.Authorization = `Bearer ${this.cfg.apiKey}`;
    const data = await postJson(
      this.cfg.baseUrl,
      headers,
      {
        model: this.cfg.model,
        temperature: this.cfg.temperature ?? 0,
        max_tokens: this.maxOutputTokens,
        ...(reportsCost(this.cfg.baseUrl) ? { usage: { include: true } } : {}),
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: this.userText(obs) },
              { type: 'image_url', image_url: { url: `data:${obs.mimeType};base64,${b64}` } },
            ],
          },
        ],
      },
      this.cfg
    );
    this.usage.record(data);
    const content = data.choices?.[0]?.message?.content;
    const text = Array.isArray(content) ? content.map((c: any) => c.text || '').join('') : content;
    if (!text) throw new PlannerError(wasCutOff(data) ? cutOffMessage(this.maxOutputTokens, data, false) : 'Model returned an empty reply.');
    return { text, cutOff: wasCutOff(data), data };
  }

  private async callAnthropic(obs: PlannerObservation, b64: string): Promise<{ text: string; cutOff: boolean; data: any }> {
    const data = await postJson(
      this.cfg.baseUrl,
      { 'x-api-key': this.cfg.apiKey || '', 'anthropic-version': '2023-06-01', ...(this.cfg.extraHeaders || {}) },
      {
        model: this.cfg.model,
        max_tokens: this.maxOutputTokens,
        system: SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: obs.mimeType, data: b64 } },
              { type: 'text', text: this.userText(obs) },
            ],
          },
        ],
      },
      this.cfg
    );
    this.usage.record(data);
    const text = (data.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
    if (!text) throw new PlannerError(wasCutOff(data) ? cutOffMessage(this.maxOutputTokens, data, false) : 'Model returned an empty reply.');
    return { text, cutOff: wasCutOff(data), data };
  }

  /** Parses and validates the model's JSON reply (exported for tests). */
  public static parseReply(text: string, maxActions = 5): PlannerDecision {
    const j = extractJsonObject(text);
    const status = String(j.status || 'continue').toLowerCase();
    if (status === 'done') return { kind: 'done', summary: String(j.summary || j.reasoning || 'Goal reported as done by the model.') };
    if (status === 'fail') return { kind: 'fail', reason: String(j.summary || j.reasoning || 'The model gave up.') };
    const raw: any[] = Array.isArray(j.actions) ? j.actions : [];
    if (!raw.length) throw new PlannerError('Model reply had status "continue" but no actions.');
    const actions = raw.slice(0, maxActions).map(toPrimitive);
    return { kind: 'actions', actions, reasoning: j.reasoning ? String(j.reasoning) : undefined, targetLabel: j.target ? String(j.target) : undefined };
  }
}

function num(v: unknown, field: string): number {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new PlannerError(`Action field "${field}" must be a number.`);
  return Math.round(n);
}

export function toPrimitive(a: any): ActionPrimitive {
  switch (String(a?.type || '').toLowerCase()) {
    case 'click':
    case 'left_click':
    case 'double_click':
    case 'right_click': {
      const t = String(a.type).toLowerCase();
      const button: MouseButton = t === 'right_click' ? 'right' : (['left', 'right', 'middle'].includes(a.button) ? a.button : 'left');
      const count = (t === 'double_click' ? 2 : [1, 2, 3].includes(Number(a.count)) ? Number(a.count) : 1) as 1 | 2 | 3;
      return a.x !== undefined ? { type: 'mouse_click', button, count, x: num(a.x, 'x'), y: num(a.y, 'y') } : { type: 'mouse_click', button, count };
    }
    case 'move':
      return { type: 'mouse_move', x: num(a.x, 'x'), y: num(a.y, 'y') };
    case 'drag':
      return { type: 'mouse_drag', fromX: num(a.fromX, 'fromX'), fromY: num(a.fromY, 'fromY'), toX: num(a.toX, 'toX'), toY: num(a.toY, 'toY') };
    case 'scroll':
      return {
        type: 'mouse_scroll',
        deltaY: num(a.dy ?? 0, 'dy'),
        deltaX: a.dx !== undefined ? num(a.dx, 'dx') : undefined,
        x: a.x !== undefined ? num(a.x, 'x') : undefined,
        y: a.y !== undefined ? num(a.y, 'y') : undefined,
      };
    case 'type':
      if (typeof a.text !== 'string') throw new PlannerError('Action "type" needs a text string.');
      return { type: 'key_type_text', text: a.text };
    case 'key':
    case 'keypress': {
      if (typeof a.key !== 'string' || !a.key) throw new PlannerError('Action "key" needs a key string.');
      const { key, modifiers } = splitCombo(a.key, (a.modifiers || []) as KeyModifier[]);
      return { type: 'key_press', key, modifiers: modifiers.length ? modifiers : undefined };
    }
    case 'wait':
      return { type: 'wait', durationMs: Math.min(10000, Math.max(0, num(a.ms ?? 1000, 'ms'))) };
    case 'launch':
    case 'launch_app':
    case 'open_app':
      return parseLaunchInput(a);
    default:
      throw new PlannerError(`Unknown action type "${a?.type}".`);
  }
}
