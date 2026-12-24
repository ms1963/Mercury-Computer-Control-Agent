export type Platform = 'win32' | 'darwin' | 'linux';

export type KeyModifier = 'Ctrl' | 'Alt' | 'Shift' | 'Meta';

export type MouseButton = 'left' | 'right' | 'middle';

export interface BoundingBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export type ActionPrimitive =
  | { type: 'mouse_move'; x: number; y: number }
  | { type: 'mouse_click'; button: MouseButton; count: 1 | 2 | 3; x?: number; y?: number }
  | { type: 'mouse_drag'; fromX: number; fromY: number; toX: number; toY: number }
  | { type: 'mouse_scroll'; deltaY: number; deltaX?: number; x?: number; y?: number }
  | { type: 'key_press'; key: string; modifiers?: KeyModifier[] }
  | { type: 'key_type_text'; text: string; delayMs?: number }
  | { type: 'wait'; durationMs: number }
  /** Start a program by name (no paths, no shell). Checked by RiskClassifier: allow-list or operator approval. */
  | { type: 'launch_app'; app: string; args?: string[] }
  | { type: 'capture_screen'; region?: BoundingBox };

export interface ActionRiskAssessment {
  riskLevel: 'safe' | 'needs_confirmation' | 'blocked';
  reason: string;
}
