import type { ActionPrimitive } from '../types/action.ts';
import { type ActionOutcome, type IActionPlanner, type PlannerDecision, type PlannerObservation, PlannerError } from './IActionPlanner.ts';
import { postJson, type HttpOptions } from './ModelHttp.ts';
import { UsageRecorder, type ModelUsage } from './UsageMeter.ts';
import { splitCombo } from '../os/native/KeyMap.ts';
import { LAUNCH_INPUT_SCHEMA, LAUNCH_TOOL_DESCRIPTION, LAUNCH_TOOL_NAME, parseLaunchInput } from './LaunchTool.ts';

export interface AnthropicComputerUseConfig extends HttpOptions {
  apiKey: string;
  model: string;
  /** Default https://api.anthropic.com/v1/messages */
  baseUrl?: string;
  /** Default computer_toolset_20260801 (override with MCCA_ANTHROPIC_TOOLSET). */
  toolset?: string;
  /** Default 2026-10-21 (override with MCCA_ANTHROPIC_VERSION). */
  anthropicVersion?: string;
  maxTokens?: number;
}

interface PendingToolUse {
  id: string;
  name: string;
  /** Index into the actions returned for this step, or -1 if no OS action was needed (screenshot, …). */
  actionIndex: number;
  /** Number of primitives this tool call expanded to (e.g. key with repeat). */
  actionCount: number;
  /** Error text when the tool call could not be mapped to an action. */
  error?: string;
}

const SYSTEM = `You operate the user's real computer for MCCA. Work step by step and verify each step with a screenshot.
Never perform destructive, financial or messaging operations unless the user's goal explicitly asks for them.
When the goal is complete, reply with a short summary and stop calling tools. If it is impossible, explain why and stop.`;

/**
 * Planner backed by Anthropic's native computer-use toolset (Messages API).
 * The conversation (tool_use / tool_result pairs) is kept across steps so Claude has full context.
 * Coordinates refer to the screenshot we send; the ExecutionLoop maps them back to screen pixels.
 */
export class AnthropicComputerUsePlanner implements IActionPlanner {
  private readonly usage = new UsageRecorder();
  public readonly needsImage = true;
  public readonly name: string;
  private cfg: AnthropicComputerUseConfig;
  private messages: any[] = [];
  private pending: PendingToolUse[] = [];

  constructor(cfg: AnthropicComputerUseConfig) {
    this.cfg = cfg;
    this.name = `anthropic-computer-use (${cfg.model})`;
  }

  public reset(): void {
    this.messages = [];
    this.pending = [];
  }

  private image(obs: PlannerObservation) {
    return { type: 'image', source: { type: 'base64', media_type: obs.mimeType, data: obs.screenshot.toString('base64') } };
  }

  public drainUsage(): Array<ModelUsage | null> {
    return this.usage.drain();
  }

  public async decide(obs: PlannerObservation): Promise<PlannerDecision> {
    if (!obs.mimeType.startsWith('image/')) throw new PlannerError('Computer use needs a real screenshot (not the simulated desktop).');

    if (this.messages.length === 0) {
      this.messages.push({
        role: 'user',
        content: [
          { type: 'text', text: `Goal: ${obs.goal}${obs.parameters ? `\nParameters: ${JSON.stringify(obs.parameters)}` : ''}${obs.platform ? `\nOperating system: ${obs.platform}` : ''}\nThe current screen (${obs.width}x${obs.height}) is attached.` },
          this.image(obs),
        ],
      });
    } else {
      this.messages.push({ role: 'user', content: this.buildToolResults(obs) });
    }

    const data = await postJson(
      this.cfg.baseUrl || 'https://api.anthropic.com/v1/messages',
      {
        'x-api-key': this.cfg.apiKey,
        'anthropic-version': this.cfg.anthropicVersion || process.env.MCCA_ANTHROPIC_VERSION || '2026-10-21',
      },
      {
        model: this.cfg.model,
        max_tokens: this.cfg.maxTokens ?? 2048,
        system: SYSTEM,
        tools: [
          { type: this.cfg.toolset || process.env.MCCA_ANTHROPIC_TOOLSET || 'computer_toolset_20260801' },
          { name: LAUNCH_TOOL_NAME, description: LAUNCH_TOOL_DESCRIPTION, input_schema: LAUNCH_INPUT_SCHEMA },
        ],
        messages: this.messages,
      },
      this.cfg
    );
    this.usage.record(data);
    const content: any[] = data.content || [];
    this.messages.push({ role: 'assistant', content });
    return this.interpret(content);
  }

  /** Converts the assistant reply into a decision and remembers which tool_use ids await results. */
  public interpret(content: any[]): PlannerDecision {
    const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    const uses = content.filter((c) => c.type === 'tool_use');
    this.pending = [];
    if (uses.length === 0) {
      return { kind: 'done', summary: text || 'Claude reported the task as finished.' };
    }
    const actions: ActionPrimitive[] = [];
    for (const u of uses) {
      try {
        const mapped = AnthropicComputerUsePlanner.mapToolUse(u.name, u.input || {});
        if (mapped) {
          this.pending.push({ id: u.id, name: u.name, actionIndex: actions.length, actionCount: mapped.length });
          actions.push(...mapped);
        } else {
          this.pending.push({ id: u.id, name: u.name, actionIndex: -1, actionCount: 0 });
        }
      } catch (err: any) {
        this.pending.push({ id: u.id, name: u.name, actionIndex: -1, actionCount: 0, error: err.message });
      }
    }
    if (actions.length === 0) {
      // Only screenshot/unsupported requests: run a no-op so the loop takes a fresh screenshot.
      actions.push({ type: 'wait', durationMs: 0 });
    }
    return { kind: 'actions', actions, reasoning: text || uses.map((u) => u.name).join(', ') };
  }

  private buildToolResults(obs: PlannerObservation): any[] {
    const outcomes: ActionOutcome[] = obs.history[obs.history.length - 1]?.outcomes || [];
    const results: any[] = [];
    this.pending.forEach((p, i) => {
      const isLast = i === this.pending.length - 1;
      const own = p.actionIndex >= 0 ? outcomes.slice(p.actionIndex, p.actionIndex + p.actionCount) : [];
      const outcome = own.find((o) => o.status !== 'executed') || own[0];
      let errorText = p.error;
      if (!errorText && outcome && outcome.status !== 'executed') {
        errorText =
          outcome.status === 'blocked'
            ? `Blocked by MCCA safety policy: ${outcome.detail || ''}`
            : outcome.status === 'skipped'
              ? 'Not executed: an earlier computer action in this turn failed.'
              : `Action failed: ${outcome.detail || 'unknown error'}`;
      }
      // Results for the custom launch tool carry no toolset name; computer-toolset members do.
      const block: any = p.name === LAUNCH_TOOL_NAME ? { type: 'tool_result', tool_use_id: p.id } : { type: 'tool_result', tool_use_id: p.id, toolset_name: 'computer' };
      if (errorText) {
        block.is_error = true;
        block.content = [{ type: 'text', text: errorText }];
        if (isLast) block.content.push(this.image(obs));
      } else if (isLast || p.name === 'screenshot' || p.name === 'zoom') {
        block.content = [this.image(obs)];
      } else {
        block.content = [{ type: 'text', text: 'ok' }];
      }
      results.push(block);
    });
    return results;
  }

  /** Maps one computer-toolset member call to MCCA action primitives (null = no OS action needed). */
  public static mapToolUse(name: string, input: any): ActionPrimitive[] | null {
    const xy = (c: any): { x?: number; y?: number } => (Array.isArray(c) && c.length === 2 ? { x: Math.round(c[0]), y: Math.round(c[1]) } : {});
    const click = (button: 'left' | 'right' | 'middle', count: 1 | 2 | 3): ActionPrimitive[] => [{ type: 'mouse_click', button, count, ...xy(input.coordinate) }];
    switch (name) {
      case LAUNCH_TOOL_NAME:
        return [parseLaunchInput(input)];
      case 'screenshot':
      case 'zoom':
        return null;
      case 'left_click':
        return click('left', 1);
      case 'right_click':
        return click('right', 1);
      case 'middle_click':
        return click('middle', 1);
      case 'double_click':
        return click('left', 2);
      case 'triple_click':
        return click('left', 3);
      case 'mouse_move': {
        const p = xy(input.coordinate);
        if (p.x === undefined) throw new Error('mouse_move needs a coordinate');
        return [{ type: 'mouse_move', x: p.x, y: p.y! }];
      }
      case 'left_click_drag': {
        const a = xy(input.start_coordinate), b = xy(input.coordinate);
        if (a.x === undefined || b.x === undefined) throw new Error('left_click_drag needs start_coordinate and coordinate');
        return [{ type: 'mouse_drag', fromX: a.x, fromY: a.y!, toX: b.x, toY: b.y! }];
      }
      case 'scroll': {
        const amount = Math.max(1, Math.round(Number(input.scroll_amount) || 3));
        const dir = String(input.scroll_direction || 'down');
        const p = xy(input.coordinate);
        return [{
          type: 'mouse_scroll',
          deltaY: dir === 'down' ? amount : dir === 'up' ? -amount : 0,
          deltaX: dir === 'right' ? amount : dir === 'left' ? -amount : undefined,
          ...p,
        }];
      }
      case 'type':
        if (typeof input.text !== 'string') throw new Error('type needs text');
        return [{ type: 'key_type_text', text: input.text }];
      case 'key':
      case 'hold_key': {
        if (typeof input.text !== 'string') throw new Error(`${name} needs text`);
        const repeat = Math.min(20, Math.max(1, Number(input.repeat) || 1));
        const { key, modifiers } = splitCombo(input.text);
        return Array.from({ length: repeat }, () => ({ type: 'key_press', key, modifiers: modifiers.length ? modifiers : undefined }) as ActionPrimitive);
      }
      case 'wait':
        return [{ type: 'wait', durationMs: Math.min(10000, Math.round((Number(input.duration) || 1) * 1000)) }];
      case 'cursor_position':
      case 'left_mouse_down':
      case 'left_mouse_up':
        throw new Error(`"${name}" is not supported by MCCA; use left_click_drag or clicks instead.`);
      default:
        throw new Error(`Unknown computer tool "${name}".`);
    }
  }
}
