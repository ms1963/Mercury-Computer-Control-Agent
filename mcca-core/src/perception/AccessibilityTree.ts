import type { BoundingBox, UIElement, UIRole } from '../types/perception.ts';

export interface RawAccessibilityNode {
  id?: string;
  role?: string;
  name?: string;
  value?: string;
  bounds?: BoundingBox;
  children?: RawAccessibilityNode[];
}

export class AccessibilityTree {
  public parseNode(raw: RawAccessibilityNode): UIElement[] {
    const elements: UIElement[] = [];

    const traverse = (node: RawAccessibilityNode) => {
      if (node.bounds) {
        elements.push({
          id: node.id || `ax-node-${crypto.randomUUID().slice(0, 8)}`,
          role: this.normalizeRole(node.role),
          label: node.name,
          value: node.value,
          box: node.bounds,
          isClickable: this.isClickableRole(node.role),
          confidence: 1.0
        });
      }

      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          traverse(child);
        }
      }
    };

    traverse(raw);
    return elements;
  }

  public findElementByLabel(elements: UIElement[], labelSubstring: string): UIElement | undefined {
    const lower = labelSubstring.toLowerCase();
    return elements.find((el) => el.label && el.label.toLowerCase().includes(lower));
  }

  private normalizeRole(role?: string): UIRole {
    if (!role) return 'unknown';
    const r = role.toLowerCase();
    if (r.includes('button')) return 'button';
    if (r.includes('edit') || r.includes('input') || r.includes('text field')) return 'input';
    if (r.includes('menu')) return 'menu_item';
    if (r.includes('window')) return 'window';
    if (r.includes('tab')) return 'tab';
    if (r.includes('check')) return 'checkbox';
    if (r.includes('dialog')) return 'dialog';
    return 'unknown';
  }

  private isClickableRole(role?: string): boolean {
    const normalized = this.normalizeRole(role);
    return ['button', 'input', 'menu_item', 'tab', 'checkbox'].includes(normalized);
  }
}
