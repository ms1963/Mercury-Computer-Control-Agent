import type { ActionPrimitive } from './action.ts';

/** One-line, log-safe description. Typed text is reported by length only, never by content. */
export function describeAction(a: ActionPrimitive): string {
  switch (a.type) {
    case 'mouse_click':
      return `${a.count === 2 ? 'double-' : ''}${a.button} click${a.x !== undefined ? ` at (${a.x}, ${a.y})` : ''}`;
    case 'mouse_move':
      return `move mouse to (${a.x}, ${a.y})`;
    case 'mouse_drag':
      return `drag (${a.fromX}, ${a.fromY}) -> (${a.toX}, ${a.toY})`;
    case 'mouse_scroll':
      return `scroll ${a.deltaY > 0 ? 'down' : 'up'} ${Math.abs(a.deltaY)}`;
    case 'key_press':
      return `press ${[...(a.modifiers || []), a.key].join('+')}`;
    case 'key_type_text':
      return `type ${a.text.length} characters`;
    case 'wait':
      return `wait ${a.durationMs} ms`;
    case 'launch_app':
      return `launch ${a.app}${a.args?.length ? ` ${a.args.map((x) => JSON.stringify(x)).join(' ')}` : ''}`;
    default:
      return a.type;
  }
}
