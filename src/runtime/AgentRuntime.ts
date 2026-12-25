import type { IOSController } from '../os/IOSController.ts';
import { isSimulatedController } from '../os/IOSController.ts';
import { createOSController } from '../os/OSControllerFactory.ts';
import { ScreenCapturer } from '../perception/ScreenCapturer.ts';
import { VisualGrounder, SimulatedDesktopGrounder } from '../perception/VisualGrounder.ts';
import { ActionValidator } from '../safety/ActionValidator.ts';
import { EmergencyKillSwitch, type KillSwitchOptions } from '../safety/EmergencyKillSwitch.ts';
import { AuditLogger } from '../safety/AuditLogger.ts';
import { ExecutionLoop } from '../orchestrator/ExecutionLoop.ts';
import { MercuryAgentClient } from '../integration/MercuryAgentClient.ts';
import { createPlannerFromConfig, type PlannerFactoryOptions } from '../planner/PlannerFactory.ts';
import type { ReinforcementLearningEngine } from '../learning/ReinforcementLearningEngine.ts';
import type { IActionPlanner } from '../planner/IActionPlanner.ts';
import { EnterpriseSafetyGuardrailsEngine, type UserApprovalHandler } from '../safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';
import { loadConfig, type ResolvedConfig } from '../config/ConfigLoader.ts';
import { ScreenshotRedactor } from '../safety/vault/ScreenshotRedactor.ts';
import type { CostSettings } from '../planner/UsageMeter.ts';
import { GuidanceLoop, type GuidanceLoopOptions } from '../guide/GuidanceLoop.ts';
import { createGuidancePlannerFromConfig, type IGuidancePlanner } from '../guide/GuidancePlanner.ts';

export interface AgentRuntimeOptions {
  simulate?: boolean;
  /** Pre-built controller (tests, embedding). Overrides `simulate`. */
  os?: IOSController;
  /** Explicit planner. Default: built from configuration for real desktops, scripted demo for simulated ones. */
  planner?: IActionPlanner | null;
  config?: ResolvedConfig;
  approvalHandler?: UserApprovalHandler;
  plannerOptions?: PlannerFactoryOptions;
  killSwitch?: KillSwitchOptions;
  /** Default: the persistent signed log in ~/.mcca/audit. */
  audit?: AuditLogger;
  rlEngine?: ReinforcementLearningEngine;
  settleMs?: number;
  /** Default: from MCCA_REDACT_SCREENSHOTS / MCCA_REDACT_TYPES; null turns redaction off. */
  screenshotRedactor?: ScreenshotRedactor | null;
  /** Default: MCCA_PRICE_* / MCCA_MAX_COST_USD, validated at the start of every task. */
  costSettings?: CostSettings;
  /** Planner for on-screen guidance. Default: built from configuration on real desktops. */
  guidancePlanner?: IGuidancePlanner | null;
  /** Overlay, display and timing options of guidance mode (tests inject the overlay here). */
  guidance?: Omit<GuidanceLoopOptions, 'planner' | 'screenshotRedactor' | 'costSettings'>;
}

export interface AgentRuntime {
  os: IOSController;
  loop: ExecutionLoop;
  /** On-screen guidance (the user acts; MCCA only highlights). Uses a read-only view of the controller. */
  guide: GuidanceLoop;
  client: MercuryAgentClient;
  audit: AuditLogger;
  killSwitch: EmergencyKillSwitch;
  validator: ActionValidator;
  planner: IActionPlanner | null;
  simulated: boolean;
  config: ResolvedConfig;
}

/** Wires controller, planner, safety and audit together the same way for the CLI, shell, agent facade and MCP. */
export async function createAgentRuntime(opts: AgentRuntimeOptions = {}): Promise<AgentRuntime> {
  const os = opts.os ?? (await createOSController({ simulate: opts.simulate }));
  const simulated = isSimulatedController(os);
  const config = opts.config ?? loadConfig();
  const audit = opts.audit ?? AuditLogger.persistent();
  // Guardrail decisions go into the same signed log as task events.
  const validator = new ActionValidator(new EnterpriseSafetyGuardrailsEngine({ auditLogger: audit }));
  if (opts.approvalHandler) validator.getGuardrailsEngine().setApprovalHandler(opts.approvalHandler);
  // The global stop hotkey watches the real keyboard; a simulated desktop has nothing to protect.
  const killSwitch = new EmergencyKillSwitch(simulated ? { hotkey: null, ...opts.killSwitch } : opts.killSwitch);

  let planner: IActionPlanner | null = null;
  if (opts.planner !== undefined) planner = opts.planner;
  else if (!simulated) planner = createPlannerFromConfig(config, opts.plannerOptions);

  const loop = new ExecutionLoop(
    os,
    // The element-list grounder understands only simulated frames; real desktops are grounded by the planner's model.
    new VisualGrounder(simulated ? new SimulatedDesktopGrounder() : undefined),
    new ScreenCapturer(os),
    validator,
    killSwitch,
    audit,
    opts.rlEngine,
    {
      planner: planner ?? undefined,
      settleMs: opts.settleMs,
      screenshotRedactor: opts.screenshotRedactor !== undefined ? opts.screenshotRedactor : ScreenshotRedactor.fromEnv(),
      costSettings: opts.costSettings,
    }
  );
  let guidancePlanner: IGuidancePlanner | null = null;
  if (opts.guidancePlanner !== undefined) guidancePlanner = opts.guidancePlanner;
  else if (!simulated) guidancePlanner = createGuidancePlannerFromConfig(config);
  const guide = new GuidanceLoop(os, validator, killSwitch, audit, {
    ...opts.guidance,
    planner: guidancePlanner,
    screenshotRedactor: opts.screenshotRedactor !== undefined ? opts.screenshotRedactor : ScreenshotRedactor.fromEnv(),
    costSettings: opts.costSettings,
  });
  return { os, loop, guide, client: new MercuryAgentClient(loop), audit, killSwitch, validator, planner, simulated, config };
}

export const SIMULATION_BANNER = [
  '================================================================',
  '  SIMULATION MODE: no real desktop is being controlled.',
  '  Windows, files and clicks below exist only inside MCCA\'s',
  '  simulated desktop. Results are labelled [SIMULATED].',
  '================================================================',
].join('\n');
