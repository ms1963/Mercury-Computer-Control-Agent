import type { BoundingBox, ScreenCapture, UIElement } from '../types/perception.ts';
import type { AccessibilityGrounder } from './accessibility/AccessibilityGrounder.ts';
import { TemplateMatchingGrounder } from './template/TemplateMatchingGrounder.ts';

export interface VLMProviderResponse {
  found: boolean;
  role?: string;
  label?: string;
  box?: BoundingBox;
  clickPoint?: { x: number; y: number };
  confidence?: number;
}

export interface IVLMProvider {
  groundElement(screenshotBase64: string, targetDescription: string, uiContext?: string): Promise<VLMProviderResponse>;
}

/** True for frames produced by the simulated desktop (VirtualOSController): JSON marked `simulated: true`, never a PNG. */
export function parseSimulatedFrame(buf: Buffer | undefined): { elements: UIElement[] } | null {
  if (!buf || buf.length === 0 || buf[0] !== 0x7b) return null;
  try {
    const frame = JSON.parse(buf.toString('utf-8'));
    return frame && frame.simulated === true && Array.isArray(frame.elements) ? frame : null;
  } catch {
    return null;
  }
}

/**
 * Grounder for the SIMULATED desktop only (`mcca demo --simulate`, the API option `simulate: true`, tests).
 * It looks the target up in the element list embedded in the simulated frame. Anything else (a real
 * PNG screenshot) is answered with `found: false`. AgentRuntime wires it only for simulated controllers.
 */
export class SimulatedDesktopGrounder implements IVLMProvider {
  public async groundElement(
    screenshotBase64: string,
    targetDescription: string,
    _uiContext?: string
  ): Promise<VLMProviderResponse> {
    {
      const parsed = parseSimulatedFrame(Buffer.from(screenshotBase64, 'base64'));
      if (parsed) {
        const query = targetDescription.toLowerCase();
        const matched = parsed.elements.find((el: UIElement) => {
          const label = (el.label || '').toLowerCase();
          const role = (el.role || '').toLowerCase();
          return (
            label.includes(query) ||
            query.includes(label) ||
            (query.includes('save') && label.includes('save')) ||
            (query.includes('template') && label.includes('letter')) ||
            (query.includes('letter') && label.includes('letter')) ||
            (query.includes('editor') && role === 'input') ||
            (query.includes('file name') && label.includes('file name'))
          );
        });

        if (matched) {
          const box = matched.box;
          const clickPoint = {
            x: Math.round((box.xmin + box.xmax) / 2),
            y: Math.round((box.ymin + box.ymax) / 2),
          };

          return {
            found: true,
            role: matched.role,
            label: matched.label,
            box,
            clickPoint,
            confidence: matched.confidence ?? 0, // 0 = not reported; never invent a score
          };
        }
      }
    }

    // No silent guessing: an element that cannot be located is reported as not found.
    return { found: false, label: targetDescription, confidence: 0 };
  }
}

export class VisualGrounder {
  private vlmProvider?: IVLMProvider;
  private a11yGrounder?: AccessibilityGrounder;
  private templateGrounder?: TemplateMatchingGrounder;

  constructor(
    vlmProvider?: IVLMProvider,
    a11yGrounder?: AccessibilityGrounder,
    templateGrounder: TemplateMatchingGrounder = new TemplateMatchingGrounder()
  ) {
    this.vlmProvider = vlmProvider;
    this.a11yGrounder = a11yGrounder;
    this.templateGrounder = templateGrounder;
  }

  public setAccessibilityGrounder(a11yGrounder: AccessibilityGrounder): void {
    this.a11yGrounder = a11yGrounder;
  }

  public setTemplateGrounder(templateGrounder: TemplateMatchingGrounder): void {
    this.templateGrounder = templateGrounder;
  }

  public getTemplateGrounder(): TemplateMatchingGrounder | undefined {
    return this.templateGrounder;
  }

  public async ground(
    capture: ScreenCapture,
    targetDescription: string,
    uiContext?: string
  ): Promise<{ element: UIElement; clickCoordinates: { x: number; y: number }; source?: string } | null> {
    // 1. Local accessibility-tree lookup (no network or model call)
    if (this.a11yGrounder) {
      const a11yResult = this.a11yGrounder.queryElement(targetDescription);
      if (a11yResult.found && a11yResult.confidence >= 0.75 && a11yResult.node) {
        const node = a11yResult.node;
        const element: UIElement = {
          id: `a11y-${node.id}`,
          role: node.role as any,
          label: node.name,
          box: {
            xmin: node.bounds.x,
            ymin: node.bounds.y,
            xmax: node.bounds.x + node.bounds.width,
            ymax: node.bounds.y + node.bounds.height,
          },
          isClickable: true,
          confidence: a11yResult.confidence,
        };

        return {
          element,
          clickCoordinates: a11yResult.coordinates,
          source: 'accessibility-tree-fastpath',
        };
      }
    }

    // 2. Local template / perceptual icon cache (no network or model call)
    if (this.templateGrounder) {
      const templateResult = this.templateGrounder.match(targetDescription, {
        screenshot: capture.buffer,
        screenWidth: capture.width,
        screenHeight: capture.height,
      });

      if (templateResult.found && templateResult.box && templateResult.clickPoint && templateResult.confidence >= 0.85) {
        const element: UIElement = {
          id: `template-${templateResult.templateId || 'icon'}`,
          role: 'button',
          label: templateResult.templateName || targetDescription,
          box: templateResult.box,
          isClickable: true,
          confidence: templateResult.confidence,
        };

        return {
          element,
          clickCoordinates: templateResult.clickPoint,
          source: 'local-template-cache-fastpath',
        };
      }
    }

    // 3. Vision model (none configured: not found, never a guess)
    if (!this.vlmProvider) return null;
    const base64 = capture.buffer.toString('base64');
    const response = await this.vlmProvider.groundElement(base64, targetDescription, uiContext);

    if (!response.found || !response.box || !response.clickPoint) {
      return null;
    }

    const element: UIElement = {
      id: `grounded-${crypto.randomUUID().slice(0, 8)}`,
      role: (response.role as any) || 'button',
      label: response.label || targetDescription,
      box: response.box,
      isClickable: true,
      confidence: response.confidence ?? 0, // 0 = not reported by the model
    };

    return {
      element,
      clickCoordinates: response.clickPoint,
      source: 'vlm-grounding',
    };
  }
}
