import type { IOSController } from './IOSController.ts';
import { VirtualOSController } from './VirtualOSController.ts';
import { LinuxController } from './LinuxController.ts';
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
 * the caller may choose --simulate explicitly.
 */
export async function createOSController(opts: OSControllerOptions = {}): Promise<IOSController> {
  const platform = opts.platform ?? process.platform;
  let os: IOSController;
  if (opts.simulate) {
    os = new VirtualOSController();
  } else if (platform === 'linux') {
    os = new LinuxController();
  } else if (platform === 'win32') {
    os = new WindowsController();
  } else if (platform === 'darwin') {
    os = new MacOSController();
  } else {
    throw new OSControllerUnavailableError(
      `No desktop controller for platform "${platform}". Supported: linux (X11), win32, darwin. Use --simulate for the offline demo.`
    );
  }
  if (opts.initialize === false) return os;
  try {
    await os.initialize();
  } catch (err: any) {
    throw new OSControllerUnavailableError(
      `The ${platform} desktop controller could not start: ${String(err?.message || err).replace(/\.+$/, "")}. ` +
        'Fix the requirement above, or run with --simulate to use the simulated desktop.'
    );
  }
  return os;
}
