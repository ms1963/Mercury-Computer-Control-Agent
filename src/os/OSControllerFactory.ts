import type { IOSController } from './IOSController.ts';
import { VirtualOSController } from './VirtualOSController.ts';
import { LinuxController } from './LinuxController.ts';
import { WaylandController, selectLinuxBackend } from './WaylandController.ts';
import { WindowsController } from './WindowsController.ts';
import { MacOSController } from './MacOSController.ts';

export interface OSControllerOptions {
  /** Use the simulated desktop instead of the real one. */
  simulate?: boolean;
  /** Override platform detection (tests). Defaults to process.platform. */
  platform?: NodeJS.Platform | string;
  /** Initialize the controller before returning it (default true). */
  initialize?: boolean;
}

export class OSControllerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OSControllerUnavailableError';
  }
}

/**
 * Picks the controller for the current platform. There is deliberately no silent fallback to the
 * simulated desktop: if the real controller cannot start, the error explains what is missing and
 * there is no fallback.
 */
export async function createOSController(opts: OSControllerOptions = {}): Promise<IOSController> {
  const platform = opts.platform ?? process.platform;
  let os: IOSController;
  if (opts.simulate) {
    os = new VirtualOSController();
  } else if (platform === 'linux') {
    os = selectLinuxBackend() === 'wayland' ? new WaylandController() : new LinuxController();
  } else if (platform === 'win32') {
    os = new WindowsController();
  } else if (platform === 'darwin') {
    os = new MacOSController();
  } else {
    throw new OSControllerUnavailableError(
      `No desktop controller for platform "${platform}". Supported: linux (X11 or Wayland), win32, darwin.`
    );
  }
  if (opts.initialize === false) return os;
  try {
    await os.initialize();
  } catch (err: any) {
    throw new OSControllerUnavailableError(
      `The ${platform} desktop controller could not start: ${String(err?.message || err).replace(/\.+$/, "")}. ` +
        'Fix the requirement above, then run "mcca doctor" to check the setup.'
    );
  }
  return os;
}
