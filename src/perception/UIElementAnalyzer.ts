import type { IOCREngine } from './ocr/IOCREngine.ts';
import { TesseractOCRFallback } from './ocr/TesseractOCRFallback.ts';
import { EdgeDetectionSegmenter } from './ocr/EdgeDetectionSegmenter.ts';
import { isPng } from './image/PngCodec.ts';
import type { IOSController } from '../os/IOSController.ts';
import type { BoundingBox, ActionPrimitive } from '../types/action.ts';
import type {
  ScreenCapture,
  WindowInfo,
  UIElementSemantics,
  WindowAnalysisReport,
  UIRole,
} from '../types/perception.ts';

export class UIElementAnalyzer {
  private os: IOSController;
  private ocrEngine: IOCREngine;
  private edgeSegmenter: EdgeDetectionSegmenter;
  /** Non-fatal problems from the last analysis (e.g. OCR not installed). */
  public lastWarnings: string[] = [];

  constructor(
    os: IOSController,
    ocrEngine: IOCREngine = new TesseractOCRFallback(),
    edgeSegmenter: EdgeDetectionSegmenter = new EdgeDetectionSegmenter()
  ) {
    this.os = os;
    this.ocrEngine = ocrEngine;
    this.edgeSegmenter = edgeSegmenter;
  }

  /**
   * Captures the currently active window, segments all UI elements,
   * and infers what each element is used for.
   */
  public async analyzeActiveWindow(): Promise<WindowAnalysisReport> {
    const { capture, window } = await this.os.captureActiveWindow();
    return this.analyzeScreenshot(capture, window);
  }

  /**
   * Analyzes an existing screen capture and window metadata.
   */
  public async analyzeScreenshot(capture: ScreenCapture, window: WindowInfo): Promise<WindowAnalysisReport> {
    this.lastWarnings = [];
    const rawElements = await this.detectElements(capture);
    const semanticElements: UIElementSemantics[] = rawElements.map(el =>
      this.inferElementSemantics(el, window)
    );

    const primaryActions = semanticElements.filter(
      el =>
        el.affordances.includes('primary_cta') ||
        el.affordances.includes('triggers_save') ||
        el.affordances.includes('submits_dialog')
    );

    const functionalSummary = this.synthesizeWindowSummary(window, semanticElements);

    return {
      timestamp: Date.now(),
      windowId: window.id,
      windowTitle: window.title,
      ownerProcess: window.ownerProcess || window.processName || 'Unknown',
      bounds: window.bounds,
      perceptualHash: capture.perceptualHash || capture.pHash || '00000000',
      functionalSummary,
      elementCount: semanticElements.length,
      elements: semanticElements,
      primaryActions: primaryActions.length > 0 ? primaryActions : semanticElements.slice(0, 3),
    };
  }

  /**
   * Finds an element matching a functional purpose or intent.
   */
  public findElementByPurpose(
    report: WindowAnalysisReport,
    query: string
  ): UIElementSemantics | undefined {
    const q = query.toLowerCase();
    return report.elements.find(
      el =>
        el.purpose.toLowerCase().includes(q) ||
        el.label.toLowerCase().includes(q) ||
        el.affordances.some(a => a.toLowerCase().includes(q))
    );
  }

  /**
   * Finds an element by its text label.
   */
  public findElementByLabel(
    report: WindowAnalysisReport,
    label: string
  ): UIElementSemantics | undefined {
    const l = label.toLowerCase();
    return report.elements.find(el => el.label.toLowerCase().includes(l));
  }

  /**
   * Collects elements from real sources only:
   *  1. accessibility nodes attached to the capture,
   *  2. the element list embedded in a simulated (VirtualOSController, --simulate) JSON frame,
   *  3. for real PNG screenshots: Tesseract OCR words/lines plus edge-detected regions.
   * Nothing is guessed from the window title.
   */
  private async detectElements(
    capture: ScreenCapture
  ): Promise<Array<{ id: string; label: string; role: UIRole; box: BoundingBox }>> {
    const detected: Array<{ id: string; label: string; role: UIRole; box: BoundingBox }> = [];

    if (capture.accessibilityNodes && capture.accessibilityNodes.length > 0) {
      for (const node of capture.accessibilityNodes) {
        detected.push({ id: node.id, label: node.name, role: (node.role as UIRole) || 'button', box: node.bounds });
      }
    }

    const buf = capture.buffer;
    if (buf && buf.length > 0 && buf[0] === 0x7b /* '{' simulated frame */) {
      try {
        const frame = JSON.parse(buf.toString('utf-8'));
        for (const el of Array.isArray(frame.elements) ? frame.elements : []) {
          if (!el?.box) continue;
          detected.push({ id: String(el.id), label: String(el.label ?? el.id), role: (el.role as UIRole) || 'button', box: el.box });
        }
      } catch {
        /* not a simulated frame */
      }
    } else if (buf && isPng(buf)) {
      try {
        const ocr = await this.ocrEngine.recognize(buf);
        ocr.items.forEach((item, i) => {
          detected.push({ id: `ocr-${i}`, label: item.text, role: 'text', box: item.box });
        });
      } catch (err: any) {
        this.lastWarnings.push(`OCR unavailable: ${err?.message ?? err}`);
      }
      this.edgeSegmenter.segmentInteractiveRegions(buf).forEach((c, i) => {
        if (c.estimatedRole === 'unknown') return;
        const inside = detected.filter(
          d => d.role === 'text' && d.box.xmin >= c.box.xmin && d.box.xmax <= c.box.xmax && d.box.ymin >= c.box.ymin && d.box.ymax <= c.box.ymax
        );
        const label = inside.map(d => d.label).join(' ') || `${c.estimatedRole} region ${i}`;
        detected.push({ id: `edge-${i}`, label, role: c.estimatedRole === 'card' ? 'window' : (c.estimatedRole as UIRole), box: c.box });
      });
    }

    const uniqueMap = new Map<string, (typeof detected)[0]>();
    for (const el of detected) {
      if (!uniqueMap.has(el.id)) uniqueMap.set(el.id, el);
    }
    return Array.from(uniqueMap.values());
  }

  private inferElementSemantics(
    el: { id: string; label: string; role: UIRole; box: BoundingBox },
    window: WindowInfo
  ): UIElementSemantics {
    const l = el.label.toLowerCase();
    const affordances: string[] = [];
    let purpose = '';

    const centroidX = Math.round((el.box.xmin + el.box.xmax) / 2);
    const centroidY = Math.round((el.box.ymin + el.box.ymax) / 2);

    let suggestedAction: ActionPrimitive | undefined;

    if (el.role === 'button' || el.role === 'menu_item') {
      affordances.push('clickable');
      suggestedAction = {
        type: 'mouse_click',
        button: 'left',
        count: 1,
        x: centroidX,
        y: centroidY,
      };

      if (l.includes('save') || l.includes('commit')) {
        affordances.push('primary_cta', 'triggers_save');
        purpose = 'Persists the current document or data to the filesystem.';
      } else if (l.includes('cancel') || l.includes('dismiss')) {
        affordances.push('dismisses_modal');
        purpose = 'Closes the current modal dialog without applying or saving changes.';
      } else if (l.includes('business letter')) {
        affordances.push('template_selector');
        purpose = 'Creates a pre-formatted corporate business letter document.';
      } else if (l.includes('file')) {
        affordances.push('opens_menu');
        purpose = 'Opens the primary File menu with save, print, and export actions.';
      } else {
        purpose = `Triggers the '${el.label}' action in ${window.title}.`;
      }
    } else if (el.role === 'input') {
      affordances.push('editable', 'accepts_text', 'keyboard_focusable');
      suggestedAction = {
        type: 'key_type_text',
        text: '',
      };

      if (l.includes('file name') || l.includes('filename')) {
        affordances.push('filepath_entry');
        purpose = 'Text input field for entering the target save path or file name.';
      } else if (l.includes('search')) {
        affordances.push('filter_input');
        purpose = 'Queries and filters available templates or documents.';
      } else if (l.includes('canvas') || l.includes('editor')) {
        affordances.push('main_editor');
        purpose = 'Main authoring surface where document body text and tables are entered.';
      } else {
        purpose = `Text input for '${el.label}'.`;
      }
    } else {
      purpose = `Display element representing '${el.label}'.`;
    }

    return {
      elementId: el.id,
      label: el.label,
      role: el.role,
      box: el.box,
      purpose,
      affordances,
      suggestedAction,
      isEnabled: true,
      confidence: el.id.startsWith('edge-') ? 0.4 : el.id.startsWith('ocr-') ? 0.7 : 0.95,
    };
  }

  private synthesizeWindowSummary(window: WindowInfo, elements: UIElementSemantics[]): string {
    const counts = new Map<string, number>();
    for (const el of elements) counts.set(el.role, (counts.get(el.role) ?? 0) + 1);
    const parts = Array.from(counts.entries()).map(([role, n]) => `${n} ${role}`);
    const labels = elements
      .filter(e => e.role !== 'text')
      .slice(0, 5)
      .map(e => `'${e.label}'`)
      .join(', ');
    return `Window '${window.title}' (${window.ownerProcess || 'unknown process'}): ${elements.length} detected element(s)${
      parts.length ? ` [${parts.join(', ')}]` : ''
    }${labels ? `; e.g. ${labels}` : ''}.`;
  }
}
