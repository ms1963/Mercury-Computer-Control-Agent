import type { ActionPrimitive, KeyModifier, MouseButton } from '../types/action.ts';
import { type IActionPlanner, type PlannerDecision, type PlannerObservation, PlannerError } from './IActionPlanner.ts';
import { postJson, type HttpOptions } from './ModelHttp.ts';
import { UsageRecorder, type ModelUsage } from './UsageMeter.ts';
import { splitCombo } from '../os/native/KeyMap.ts';
import { LAUNCH_INPUT_SCHEMA, LAUNCH_TOOL_DESCRIPTION, LAUNCH_TOOL_NAME, parseLaunchInput } from './LaunchTool.ts';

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
  private readonly usage = new UsageRecorder();
  public readonly needsImage = true;
  public readonly name: string;
  private cfg: OpenAIComputerUseConfig;
  private previousResponseId: string | null = null;
  private pendingCall: { callId: string; safetyChecks: any[] } | null = null;
  /** launch_app function calls of the last response: where their action sits in the step, or why it was rejected. */
  private pendingFunctions: Array<{ callId: string; actionIndex: number; error?: string }> = [];

  constructor(cfg: OpenAIComputerUseConfig) {
    this.cfg = cfg;
    this.name = `openai-computer-use (${cfg.model})`;
  }

  public reset(): void {
    this.previousResponseId = null;
    this.pendingCall = null;
    this.pendingFunctions = [];
  }

  public drainUsage(): Array<ModelUsage | null> {
    return this.usage.drain();
  }

  public async decide(obs: PlannerObservation): Promise<PlannerDecision> {
    if (!obs.mimeType.startsWith('image/')) throw new PlannerError('Computer use needs a real screenshot (not the simulated desktop).');
    const imageUrl = `data:${obs.mimeType};base64,${obs.screenshot.toString('base64')}`;

    let input: any[];
    if (!this.previousResponseId || (!this.pendingCall && this.pendingFunctions.length === 0)) {
      input = [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: `Goal: ${obs.goal}${obs.parameters ? `\nParameters: ${JSON.stringify(obs.parameters)}` : ''}${obs.platform ? `\nOperating system: ${obs.platform}` : ''}\nCurrent screen (${obs.width}x${obs.height}):` },
            { type: 'input_image', image_url: imageUrl },
          ],
        },
      ];
    } else {
      const last = obs.history[obs.history.length - 1];
      const outcomes = last?.outcomes || [];
      input = this.pendingFunctions.map((f) => {
        const o = f.actionIndex >= 0 ? outcomes[f.actionIndex] : undefined;
        const output = f.error
          ? `Error: ${f.error}`
          : !o
            ? 'Not executed.'
            : o.status === 'executed'
              ? 'Started. Check the screenshot for its window.'
              : o.status === 'blocked'
                ? `Blocked by MCCA safety policy: ${o.detail || ''}`
                : `${o.status === 'skipped' ? 'Not executed' : 'Failed'}: ${o.detail || 'unknown error'}`;
        return { type: 'function_call_output', call_id: f.callId, output };
      });
      if (this.pendingCall) {
        const item: any = { type: 'computer_call_output', call_id: this.pendingCall.callId, output: { type: 'computer_screenshot', image_url: imageUrl } };
        if (this.pendingCall.safetyChecks.length) item.acknowledged_safety_checks = this.pendingCall.safetyChecks;
        input.push(item);
      } else {
        input.push({ role: 'user', content: [{ type: 'input_text', text: 'Current screen:' }, { type: 'input_image', image_url: imageUrl }] });
      }
      const problems = outcomes.filter((o) => o.status !== 'executed');
      if (problems.length) {
        input.push({
          role: 'user',
          content: [{ type: 'input_text', text: `Note: ${problems.map((p) => `${p.action.type} was ${p.status}${p.detail ? `: ${p.detail}` : ''}`).join('; ')}` }],
        });
      }
    }

    const body: any = {
      model: this.cfg.model,
      tools: [
        { type: 'computer' },
        { type: 'function', name: LAUNCH_TOOL_NAME, description: LAUNCH_TOOL_DESCRIPTION, parameters: LAUNCH_INPUT_SCHEMA, strict: false },
      ],
      instructions: INSTRUCTIONS,
      input,
      truncation: 'auto',
    };
    if (this.previousResponseId) body.previous_response_id = this.previousResponseId;

    const data = await postJson(this.cfg.baseUrl || 'https://api.openai.com/v1/responses', { Authorization: `Bearer ${this.cfg.apiKey}` }, body, this.cfg);
    this.usage.record(data);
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
    const fnCalls = output.filter((o) => o.type === 'function_call');
    this.pendingCall = null;
    this.pendingFunctions = [];
    if (!call && fnCalls.length === 0) {
      return { kind: 'done', summary: text || 'The model reported the task as finished.' };
    }
    const actions: ActionPrimitive[] = [];
    for (const f of fnCalls) {
      if (f.name !== LAUNCH_TOOL_NAME) {
        this.pendingFunctions.push({ callId: f.call_id, actionIndex: -1, error: `Unknown function "${f.name}".` });
        continue;
      }
      try {
        const parsed = parseLaunchInput(typeof f.arguments === 'string' ? JSON.parse(f.arguments || '{}') : f.arguments);
        this.pendingFunctions.push({ callId: f.call_id, actionIndex: actions.length });
        actions.push(parsed);
      } catch (err: any) {
        this.pendingFunctions.push({ callId: f.call_id, actionIndex: -1, error: err.message });
      }
    }
    if (call) {
      const checks: any[] = call.pending_safety_checks || [];
      if (checks.length) {
        const approve = this.cfg.approveSafetyChecks || (async () => false);
        if (!(await approve(checks))) {
          return { kind: 'fail', reason: `OpenAI safety check not acknowledged: ${checks.map((c) => c.message || c.code).join('; ')}` };
        }
      }
      this.pendingCall = { callId: call.call_id, safetyChecks: checks };
      const rawActions: any[] = Array.isArray(call.actions) ? call.actions : call.action ? [call.action] : [];
      actions.push(...rawActions.flatMap((a) => OpenAIComputerUsePlanner.mapAction(a)));
    }
    if (actions.length === 0) actions.push({ type: 'wait', durationMs: 0 });
    const names = [...fnCalls.map((f) => f.name), ...(call ? (Array.isArray(call.actions) ? call.actions : call.action ? [call.action] : []).map((a: any) => a.type) : [])];
    return { kind: 'actions', actions, reasoning: text || names.join(', ') };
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
