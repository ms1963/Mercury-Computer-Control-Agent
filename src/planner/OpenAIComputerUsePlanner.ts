import type { ActionPrimitive, KeyModifier, MouseButton } from '../types/action.ts';
import { type IActionPlanner, type PlannerDecision, type PlannerObservation, PlannerError } from './IActionPlanner.ts';
import { postJson, type HttpOptions } from './ModelHttp.ts';
import { splitCombo } from '../os/native/KeyMap.ts';

export interface OpenAIComputerUseConfig extends HttpOptions {
  apiKey: string;
  model: string;
  /** Default https://api.openai.com/v1/responses */
  baseUrl?: string;
  /**
   * Called when the API attaches pending_safety_checks to a computer call.
   * Return true to acknowledge and continue. Default: refuse (task fails safely).
   */
  approveSafetyChecks?: (checks: Array<{ id: string; code?: string; message?: string }>) => Promise<boolean>;
}

const INSTRUCTIONS = `You operate the user's real computer for MCCA. Verify each step on the screenshot.
Never perform destructive, financial or messaging operations unless the goal explicitly asks for them.
When the goal is complete, reply with a short summary instead of another computer call.`;

/**
 * Planner backed by OpenAI's computer-use tool (Responses API, `tools: [{ type: "computer" }]`).
 * State is carried with previous_response_id; each step answers the last computer_call with a screenshot.
 */
export class OpenAIComputerUsePlanner implements IActionPlanner {
  public readonly needsImage = true;
  public readonly name: string;
  private cfg: OpenAIComputerUseConfig;
  private previousResponseId: string | null = null;
  private pendingCall: { callId: string; safetyChecks: any[] } | null = null;

  constructor(cfg: OpenAIComputerUseConfig) {
    this.cfg = cfg;
    this.name = `openai-computer-use (${cfg.model})`;
  }

  public reset(): void {
    this.previousResponseId = null;
    this.pendingCall = null;
  }

  public async decide(obs: PlannerObservation): Promise<PlannerDecision> {
    if (!obs.mimeType.startsWith('image/')) throw new PlannerError('Computer use needs a real screenshot (not the simulated desktop).');
    const imageUrl = `data:${obs.mimeType};base64,${obs.screenshot.toString('base64')}`;

    let input: any[];
    if (!this.previousResponseId || !this.pendingCall) {
      input = [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: `Goal: ${obs.goal}${obs.parameters ? `\nParameters: ${JSON.stringify(obs.parameters)}` : ''}\nCurrent screen (${obs.width}x${obs.height}):` },
            { type: 'input_image', image_url: imageUrl },
          ],
        },
      ];
    } else {
      const item: any = { type: 'computer_call_output', call_id: this.pendingCall.callId, output: { type: 'computer_screenshot', image_url: imageUrl } };
      if (this.pendingCall.safetyChecks.length) item.acknowledged_safety_checks = this.pendingCall.safetyChecks;
      input = [item];
      const last = obs.history[obs.history.length - 1];
      const problems = last?.outcomes.filter((o) => o.status !== 'executed') || [];
      if (problems.length) {
        input.push({
          role: 'user',
          content: [{ type: 'input_text', text: `Note: ${problems.map((p) => `${p.action.type} was ${p.status}${p.detail ? `: ${p.detail}` : ''}`).join('; ')}` }],
        });
      }
    }

    const body: any = {
      model: this.cfg.model,
      tools: [{ type: 'computer' }],
      instructions: INSTRUCTIONS,
      input,
      truncation: 'auto',
    };
    if (this.previousResponseId) body.previous_response_id = this.previousResponseId;

    const data = await postJson(this.cfg.baseUrl || 'https://api.openai.com/v1/responses', { Authorization: `Bearer ${this.cfg.apiKey}` }, body, this.cfg);
    this.previousResponseId = data.id || null;
    return this.interpret(data.output || []);
  }

  /** Converts Responses API output items into a decision (exported for tests). */
  public async interpret(output: any[]): Promise<PlannerDecision> {
    const text = output
      .filter((o) => o.type === 'message')
      .flatMap((o) => o.content || [])
      .filter((c: any) => c.type === 'output_text')
      .map((c: any) => c.text)
      .join('\n')
      .trim();
    const call = output.find((o) => o.type === 'computer_call');
    if (!call) {
      this.pendingCall = null;
      return { kind: 'done', summary: text || 'The model reported the task as finished.' };
    }
    const checks: any[] = call.pending_safety_checks || [];
    if (checks.length) {
      const approve = this.cfg.approveSafetyChecks || (async () => false);
      if (!(await approve(checks))) {
        return { kind: 'fail', reason: `OpenAI safety check not acknowledged: ${checks.map((c) => c.message || c.code).join('; ')}` };
      }
    }
    this.pendingCall = { callId: call.call_id, safetyChecks: checks };
    const rawActions: any[] = Array.isArray(call.actions) ? call.actions : call.action ? [call.action] : [];
    const actions = rawActions.flatMap((a) => OpenAIComputerUsePlanner.mapAction(a));
    if (actions.length === 0) actions.push({ type: 'wait', durationMs: 0 });
    return { kind: 'actions', actions, reasoning: text || rawActions.map((a) => a.type).join(', ') };
  }

  /** Maps one OpenAI computer action to MCCA primitives (screenshot -> none). */
  public static mapAction(a: any): ActionPrimitive[] {
    const r = (v: any) => Math.round(Number(v));
    const button = (b: string): MouseButton => (b === 'right' ? 'right' : b === 'wheel' || b === 'middle' ? 'middle' : 'left');
    switch (a.type) {
      case 'screenshot':
        return [];
      case 'click':
        if (a.button === 'back' || a.button === 'forward') return [{ type: 'key_press', key: a.button === 'back' ? 'left' : 'right', modifiers: ['Alt'] }];
        return [{ type: 'mouse_click', button: button(a.button), count: 1, x: r(a.x), y: r(a.y) }];
      case 'double_click':
        return [{ type: 'mouse_click', button: 'left', count: 2, x: r(a.x), y: r(a.y) }];
      case 'move':
        return [{ type: 'mouse_move', x: r(a.x), y: r(a.y) }];
      case 'drag': {
        const path: any[] = a.path || [];
        if (path.length < 2) throw new PlannerError('drag needs a path with at least two points');
        const first = path[0], last = path[path.length - 1];
        return [{ type: 'mouse_drag', fromX: r(first.x), fromY: r(first.y), toX: r(last.x), toY: r(last.y) }];
      }
      case 'scroll': {
        // scroll_x/scroll_y are pixels; convert to wheel lines (~100 px per line).
        const lines = (px: number) => (px === 0 ? 0 : Math.sign(px) * Math.max(1, Math.round(Math.abs(px) / 100)));
        return [{ type: 'mouse_scroll', deltaY: lines(Number(a.scroll_y) || 0), deltaX: lines(Number(a.scroll_x) || 0) || undefined, x: r(a.x), y: r(a.y) }];
      }
      case 'type':
        return [{ type: 'key_type_text', text: String(a.text ?? '') }];
      case 'keypress': {
        const keys: string[] = (a.keys || []).map(String);
        const modNames: Record<string, KeyModifier> = { CTRL: 'Ctrl', CONTROL: 'Ctrl', ALT: 'Alt', OPTION: 'Alt', SHIFT: 'Shift', META: 'Meta', CMD: 'Meta', SUPER: 'Meta', WIN: 'Meta' };
        const modifiers = keys.filter((k) => modNames[k.toUpperCase()]).map((k) => modNames[k.toUpperCase()]);
        const plain = keys.filter((k) => !modNames[k.toUpperCase()]);
        if (plain.length === 0) throw new PlannerError('keypress without a non-modifier key');
        return plain.map((k) => {
          const s = splitCombo(k, modifiers);
          return { type: 'key_press', key: s.key, modifiers: s.modifiers.length ? s.modifiers : undefined } as ActionPrimitive;
        });
      }
      case 'wait':
        return [{ type: 'wait', durationMs: 1000 }];
      default:
        throw new PlannerError(`Unsupported OpenAI computer action "${a.type}"`);
    }
  }
}
