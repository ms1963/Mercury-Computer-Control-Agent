import type { IOSController } from '../os/IOSController.ts';
import { isSimulatedController } from '../os/IOSController.ts';
import { createOSController } from '../os/OSControllerFactory.ts';
import { ScreenCapturer } from '../perception/ScreenCapturer.ts';
import { VisualGrounder, DefaultVLMProvider } from '../perception/VisualGrounder.ts';
import { ActionValidator } from '../safety/ActionValidator.ts';
import { EmergencyKillSwitch, type KillSwitchOptions } from '../safety/EmergencyKillSwitch.ts';
import { AuditLogger } from '../safety/AuditLogger.ts';
import { ExecutionLoop } from '../orchestrator/ExecutionLoop.ts';
import { MercuryAgentClient } from '../integration/MercuryAgentClient.ts';
import { createPlannerFromConfig, type PlannerFactoryOptions } from '../planner/PlannerFactory.ts';
import type { ReinforcementLearningEngine } from '../learning/ReinforcementLearningEngine.ts';
import type { IActionPlanner } from '../planner/IActionPlanner.ts';
import type { UserApprovalHandler } from '../safety/guardrails/EnterpriseSafetyGuardrailsEngine.ts';
import { loadConfig, type ResolvedConfig } from '../config/ConfigLoader.ts';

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
  audit?: AuditLogger;
  rlEngine?: ReinforcementLearningEngine;
  settleMs?: number;
}

export interface AgentRuntime {
  os: IOSController;
  loop: ExecutionLoop;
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
  const audit = opts.audit ?? new AuditLogger();
  const validator = new ActionValidator();
  if (opts.approvalHandler) validator.getGuardrailsEngine().setApprovalHandler(opts.approvalHandler);
  const killSwitch = new EmergencyKillSwitch(opts.killSwitch);

  let planner: IActionPlanner | null = null;
  if (opts.planner !== undefined) planner = opts.planner;
  else if (!simulated) planner = createPlannerFromConfig(config, opts.plannerOptions);

  const loop = new ExecutionLoop(
    os,
    new VisualGrounder(new DefaultVLMProvider()),
    new ScreenCapturer(os),
    validator,
    killSwitch,
    audit,
    opts.rlEngine,
    { planner: planner ?? undefined, settleMs: opts.settleMs }
  );
  return { os, loop, client: new MercuryAgentClient(loop), audit, killSwitch, validator, planner, simulated, config };
}

export const SIMULATION_BANNER = [
  '================================================================',
  '  SIMULATION MODE: no real desktop is being controlled.',
  '  Windows, files and clicks below exist only inside MCCA\'s',
  '  simulated desktop. Results are labelled [SIMULATED].',
  '================================================================',
].join('\n');
