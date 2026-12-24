import type { ActionPrimitive } from '../types/action.ts';
import { PlannerError } from './IActionPlanner.ts';

/** Custom tool offered next to the providers' computer tools so models can start programs directly. */
export const LAUNCH_TOOL_NAME = 'launch_app';

export const LAUNCH_TOOL_DESCRIPTION =
  'Start an application on the user\'s computer by its program name (e.g. "gnome-calculator", "winword", "Calendar"), ' +
  'without a shell. Use it when the app is not visible and there is no launcher; then take a screenshot and wait for its window. ' +
  'Shells, interpreters and system tools are refused; programs outside the operator\'s allow-list or with arguments need operator approval.';

export const LAUNCH_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    app: { type: 'string', description: 'Program name, application name or macOS bundle id. No paths or shell syntax.' },
    args: { type: 'array', items: { type: 'string' }, description: 'Optional arguments (at most 8), e.g. a file or URL to open.' },
  },
  required: ['app'],
  additionalProperties: false,
} as const;

/** Validates launch input from any planner and returns the launch_app action. */
export function parseLaunchInput(input: any): ActionPrimitive {
  const app = typeof input?.app === 'string' ? input.app.trim() : '';
  if (!app) throw new PlannerError('Action "launch" needs an "app" string.');
  if (input.args !== undefined && input.args !== null && (!Array.isArray(input.args) || input.args.some((x: unknown) => typeof x !== 'string'))) {
    throw new PlannerError('Action "launch": "args" must be an array of strings.');
  }
  const args = (input.args as string[] | undefined | null)?.slice(0, 8);
  return args?.length ? { type: 'launch_app', app, args } : { type: 'launch_app', app };
}
