import type { IOSController } from '../IOSController.ts';
import type { WindowInfo } from '../../types/perception.ts';
import type { ActionPrimitive } from '../../types/action.ts';
import { CDPBrowserBridge } from './CDPBrowserBridge.ts';

export type TargetExecutionMode = 'browser_cdp' | 'desktop_vision';

/**
 * HybridEngineRouter determines whether an active window is a web browser
 * (routing to fast CDP DOM automation) or a native desktop app (routing to OS controllers).
 */
export class HybridEngineRouter {
  private cdpBridge: CDPBrowserBridge;
  private browserWindowKeywords = ['chrome', 'edge', 'firefox', 'brave', 'safari', 'browser'];

  constructor(cdpBridge?: CDPBrowserBridge) {
    this.cdpBridge = cdpBridge || new CDPBrowserBridge();
  }

  public detectTargetMode(window: WindowInfo): TargetExecutionMode {
    const title = window.title.toLowerCase();
    const isBrowser = this.browserWindowKeywords.some(kw => title.includes(kw));

    if (isBrowser && this.cdpBridge.isConnected()) {
      return 'browser_cdp';
    }
    return 'desktop_vision';
  }

  public async executeRoutedAction(
    action: ActionPrimitive,
    window: WindowInfo,
    os: IOSController,
    cdpSelector?: string
  ): Promise<{ executedVia: TargetExecutionMode; success: boolean; error?: string }> {
    const mode = this.detectTargetMode(window);

    if (mode === 'browser_cdp' && cdpSelector) {
      if (action.type === 'mouse_click') {
        const ok = await this.cdpBridge.clickElement(cdpSelector);
        return { executedVia: 'browser_cdp', success: ok };
      }
      if (action.type === 'key_type_text' && action.text) {
        const ok = await this.cdpBridge.typeText(cdpSelector, action.text);
        return { executedVia: 'browser_cdp', success: ok };
      }
    }

    // Default to OS native vision / input execution
    try {
      await os.executeAction(action);
      return { executedVia: 'desktop_vision', success: true };
    } catch (err: any) {
      return { executedVia: 'desktop_vision', success: false, error: String(err?.message ?? err) };
    }
  }

  public getCDPBridge(): CDPBrowserBridge {
    return this.cdpBridge;
  }
}
