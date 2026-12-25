import { loadConfig, type ResolvedConfig } from '../config/ConfigLoader.ts';
import { canonicalProvider, modelEndpoint, providerPreset } from '../config/ProviderPresets.ts';
import { PlannerError } from '../planner/IActionPlanner.ts';
import { extractJsonObject, postJson, type HttpOptions } from '../planner/ModelHttp.ts';
import { reportsCost, UsageRecorder, type ModelUsage } from '../planner/UsageMeter.ts';
import type { WindowInfo } from '../types/perception.ts';
import type { ModelTarget } from './GuidanceGeometry.ts';

/** What the user is asked to do with the target (used for the safety check, never executed). */
export type GuidanceGesture = 'click' | 'double_click' | 'right_click' | 'type' | 'key' | 'scroll' | 'look';

export interface GuidanceHistoryEntry {
  step: number;
  instruction: string;
  target?: string;
  /** How the step ended: the screen changed, the user pressed "next", or the step was refused by the safety policy. */
  outcome: 'screen_changed' | 'manual_next' | 'blocked';
  detail?: string;
}

export interface GuidanceObservation {
  goal: string;
  step: number;
  maxSteps: number;
  screenshot: Buffer;
  mimeType: string;
  width: number;
  height: number;
  window: WindowInfo;
  platform?: string;
  history: GuidanceHistoryEntry[];
}

export type GuidanceDecision =
  | { kind: 'step'; instruction: string; target: ModelTarget; gesture: GuidanceGesture; text?: string; reasoning?: string }
  | { kind: 'done'; summary: string }
  | { kind: 'fail'; reason: string };

/** Plans the next step the USER should perform. Never produces actions for MCCA. */
export interface IGuidancePlanner {
  readonly name: string;
  readonly reportsCost?: boolean;
  reset?(goal: string): void;
  decide(obs: GuidanceObservation): Promise<GuidanceDecision>;
  drainUsage?(): Array<ModelUsage | null>;
}

export const GUIDANCE_SYSTEM_PROMPT = `You are MCCA in GUIDANCE mode. You do NOT operate the computer. A human performs every step;
you show them, one step at a time, which control to use next. MCCA draws a highlight around your target on the real screen.
You get a screenshot of the whole screen. Coordinates are pixels in that screenshot (origin top-left).
Reply with ONE JSON object and nothing else:
{
  "status": "continue" | "done" | "fail",
  "instruction": "ONE short, plain sentence for the user, e.g. Click the 9 button.",
  "target": {"x": LEFT, "y": TOP, "w": WIDTH, "h": HEIGHT, "label": "visible name of the control"},
  "gesture": "click" | "double_click" | "right_click" | "type" | "key" | "scroll" | "look",
  "text": "only for type/key: what the user should type or press",
  "summary": "required for done/fail: what was achieved, or why guidance cannot continue",
  "reasoning": "very short"
}
Rules:
- Write "instruction" and "summary" in the SAME LANGUAGE as the goal. Max ~15 words, address the user directly.
- "target" is a tight box around the single control the user must use next (top-left corner plus size).
- One step per reply. Only declare "done" when the screenshot shows the goal is reached.
- The screen may differ from what you asked for: always plan from the CURRENT screenshot.
- Never ask for, show or repeat passwords, PINs, keys, tokens or other secrets. Say "Enter your password" without a value.
- Do not guide destructive operations (deleting data, payments, sending messages) unless the goal explicitly asks for it.
- If the needed app is not open, guide the user to open it (launcher, start menu, dock). Use "fail" if the goal is impossible or unsafe.`;

/** Output budget per guidance reply. 600 was too small: a reasoning model (qwen/qwen3.8-27b) once used all of it and returned no text. */
export const GUIDANCE_MAX_OUTPUT_TOKENS = 1500;

export interface GuidancePlannerConfig extends HttpOptions {
  provider: string;
  apiKey?: string;
  baseUrl: string;
  model: string;
  extraHeaders?: Record<string, string>;
}

const GESTURES: GuidanceGesture[] = ['click', 'double_click', 'right_click', 'type', 'key', 'scroll', 'look'];

/** Vision-model planner for guidance mode (OpenAI-compatible chat or Anthropic Messages, same wiring as the JSON planner). */
export class GuidancePlanner implements IGuidancePlanner {
  public readonly name: string;
  private readonly cfg: GuidancePlannerConfig;
  private readonly usage = new UsageRecorder();

  constructor(cfg: GuidancePlannerConfig) {
    this.cfg = cfg;
    this.name = `guidance (${cfg.provider}/${cfg.model})`;
  }

  public get reportsCost(): boolean {
    return reportsCost(this.cfg.baseUrl);
  }

  public drainUsage(): Array<ModelUsage | null> {
    return this.usage.drain();
  }

  public static userText(obs: GuidanceObservation): string {
    const lines = [`Goal: ${obs.goal}`, `Guidance step ${obs.step} of at most ${obs.maxSteps}. Screenshot size: ${obs.width}x${obs.height}.`];
    lines.push(`Focused window: "${obs.window.title}" (${obs.window.processName || obs.window.ownerProcess}).`);
    if (obs.platform) lines.push(`Operating system: ${obs.platform}.`);
    const recent = obs.history.slice(-8);
    if (recent.length) {
      lines.push('Earlier steps shown to the user:');
      for (const h of recent) {
        const how = h.outcome === 'screen_changed' ? 'the screen changed afterwards' : h.outcome === 'manual_next' ? 'the user asked for the next step' : `refused by the safety policy (${h.detail || ''})`;
        lines.push(`  ${h.step}. "${h.instruction}"${h.target ? ` [${h.target}]` : ''} -> ${how}`);
      }
    }
    return lines.join('\n');
  }

  public async decide(obs: GuidanceObservation): Promise<GuidanceDecision> {
    if (!obs.mimeType.startsWith('image/')) throw new PlannerError('Guidance needs a real screenshot.');
    const b64 = obs.screenshot.toString('base64');
    const text = this.cfg.provider === 'anthropic' ? await this.callAnthropic(obs, b64) : await this.callChat(obs, b64);
    return GuidancePlanner.parseReply(text, obs.width, obs.height);
  }

  private async callChat(obs: GuidanceObservation, b64: string): Promise<string> {
    const headers: Record<string, string> = { ...(this.cfg.extraHeaders || {}) };
    if (this.cfg.apiKey) headers.Authorization = `Bearer ${this.cfg.apiKey}`;
    const data = await postJson(
      this.cfg.baseUrl,
      headers,
      {
        model: this.cfg.model,
        temperature: 0,
        max_tokens: GUIDANCE_MAX_OUTPUT_TOKENS,
        ...(reportsCost(this.cfg.baseUrl) ? { usage: { include: true } } : {}),
        messages: [
          { role: 'system', content: GUIDANCE_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: GuidancePlanner.userText(obs) },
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
    if (!text) throw new PlannerError(GuidancePlanner.emptyReplyMessage(data.choices?.[0]?.finish_reason, data.usage?.completion_tokens));
    return text;
  }

  private async callAnthropic(obs: GuidanceObservation, b64: string): Promise<string> {
    const data = await postJson(
      this.cfg.baseUrl,
      { 'x-api-key': this.cfg.apiKey || '', 'anthropic-version': '2023-06-01', ...(this.cfg.extraHeaders || {}) },
      {
        model: this.cfg.model,
        max_tokens: GUIDANCE_MAX_OUTPUT_TOKENS,
        system: GUIDANCE_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: obs.mimeType, data: b64 } },
              { type: 'text', text: GuidancePlanner.userText(obs) },
            ],
          },
        ],
      },
      this.cfg
    );
    this.usage.record(data);
    const text = (data.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
    if (!text) throw new PlannerError(GuidancePlanner.emptyReplyMessage(data.stop_reason === 'max_tokens' ? 'length' : data.stop_reason, data.usage?.output_tokens));
    return text;
  }

  /** Explains an empty reply; a reasoning model can spend the whole output budget before writing any text (exported for tests). */
  public static emptyReplyMessage(finishReason: unknown, outputTokens: unknown): string {
    if (finishReason === 'length') {
      const used = typeof outputTokens === 'number' ? `${outputTokens} ` : '';
      return `Model returned no text: it used all ${used}output tokens (limit ${GUIDANCE_MAX_OUTPUT_TOKENS}), probably on internal reasoning. Try again or choose a model that answers directly.`;
    }
    return 'Model returned an empty reply.';
  }

  /** Parses and validates the reply; the target must lie inside the screenshot (exported for tests). */
  public static parseReply(text: string, width: number, height: number): GuidanceDecision {
    const j = extractJsonObject(text);
    const status = String(j.status || 'continue').toLowerCase();
    if (status === 'done') return { kind: 'done', summary: String(j.summary || j.instruction || 'Goal reached.') };
    if (status === 'fail') return { kind: 'fail', reason: String(j.summary || j.reasoning || 'The model could not guide this goal.') };
    const instruction = typeof j.instruction === 'string' ? j.instruction.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
    if (!instruction) throw new PlannerError('Guidance reply had no instruction.');
    const t = j.target;
    if (!t || typeof t !== 'object') throw new PlannerError('Guidance reply had no target box.');
    const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : NaN);
    let x = n(t.x), y = n(t.y), w = n(t.w ?? t.width), h = n(t.h ?? t.height);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new PlannerError('Guidance target needs numeric x and y.');
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      // Only a point was given: treat it as the centre of a small box.
      w = 40; h = 30; x -= w / 2; y -= h / 2;
    }
    if (x + w < 0 || y + h < 0 || x >= width || y >= height) throw new PlannerError(`Guidance target (${x},${y}) lies outside the ${width}x${height} screenshot.`);
    const gesture = GESTURES.includes(String(j.gesture) as GuidanceGesture) ? (String(j.gesture) as GuidanceGesture) : 'click';
    return {
      kind: 'step',
      instruction,
      target: { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), label: t.label ? String(t.label).slice(0, 120) : undefined },
      gesture,
      text: typeof j.text === 'string' && j.text ? j.text : undefined,
      reasoning: j.reasoning ? String(j.reasoning) : undefined,
    };
  }
}

/** Builds the guidance planner from `mcca setup` / environment configuration (null when no provider is configured). */
export function createGuidancePlannerFromConfig(cfg: ResolvedConfig = loadConfig()): GuidancePlanner | null {
  if (!cfg.configured || !cfg.provider) return null;
  const provider = canonicalProvider(cfg.provider);
  const preset = providerPreset(provider);
  return new GuidancePlanner({
    provider,
    apiKey: cfg.apiKey,
    baseUrl: modelEndpoint(cfg.baseUrl, preset.format, preset.url),
    model: cfg.model || preset.model,
    extraHeaders: preset.extraHeaders,
  });
}
