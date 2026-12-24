export type { BoundingBox } from './action.ts';
import type { BoundingBox, ActionPrimitive } from './action.ts';

export type UIRole =
  | 'button'
  | 'input'
  | 'password'
  | 'menu_item'
  | 'window'
  | 'text'
  | 'checkbox'
  | 'tab'
  | 'dialog'
  | 'list'
  | 'icon'
  | 'toolbar'
  | 'dropdown'
  | 'unknown';

export interface UIElement {
  id: string;
  role: UIRole;
  label?: string;
  value?: string;
  box: BoundingBox;
  isClickable: boolean;
  confidence: number;
  attributes?: Record<string, string | boolean | number>;
}

export interface WindowInfo {
  id: string;
  title: string;
  ownerProcess: string;
  processName?: string;
  bounds: BoundingBox;
  isFocused: boolean;
  isMinimized?: boolean;
}

export interface AccessibilityNode {
  id: string;
  role: string;
  name: string;
  bounds: BoundingBox;
  children?: AccessibilityNode[];
}

export interface ScreenCapture {
  buffer: Buffer;
  width: number;
  height: number;
  timestamp: number;
  perceptualHash: string;
  pHash?: string;
  accessibilityNodes?: AccessibilityNode[];
}

export interface UIElementSemantics {
  elementId: string;
  label: string;
  role: UIRole;
  box: BoundingBox;
  purpose: string;              // Semantic explanation of what this element is used for
  affordances: string[];        // e.g. ['clickable', 'submits_form', 'dismisses_modal']
  suggestedAction?: ActionPrimitive; // Ready-to-execute action primitive (e.g. click at centroid)
  isEnabled: boolean;
  confidence: number;
}

export interface WindowAnalysisReport {
  timestamp: number;
  windowId: string;
  windowTitle: string;
  ownerProcess: string;
  bounds: BoundingBox;
  perceptualHash: string;
  functionalSummary: string;     // High-level summary of the window's role and purpose
  elementCount: number;
  elements: UIElementSemantics[];
  primaryActions: UIElementSemantics[];
}
