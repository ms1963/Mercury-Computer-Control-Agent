export interface UIAffordance {
  id: string;
  label: string;
  role: 'button' | 'menu_item' | 'text_input' | 'table' | 'checkbox' | 'tab' | 'dialog_trigger';
  shortcut?: string;
  boundingBox: { x: number; y: number; width: number; height: number };
  capabilityTag: string;
  isDestructive: boolean;
}

export interface AppSemanticMap {
  appId: string;
  processName: string;
  category: 'spreadsheet' | 'document_editor' | 'erp_sap' | 'browser' | 'cad_engineering' | 'generic_desktop';
  discoveredAffordances: UIAffordance[];
  supportedUseCases: string[];
  lastMappedTimestamp: number;
  coverageScore: number;
}

export class ProactiveAppCartographer {
  private knownAppMaps: Map<string, AppSemanticMap> = new Map();

  public mapApplication(
    appId: string,
    processName: string,
    rawElements: Array<{ id: string; label: string; role: string; bbox: { x: number; y: number; width: number; height: number }; shortcut?: string }>
  ): AppSemanticMap {
    const category = this.inferAppCategory(processName, rawElements);
    const discoveredAffordances: UIAffordance[] = [];

    for (const el of rawElements) {
      const capabilityTag = this.inferCapabilityTag(el.label, el.role);
      const isDestructive = this.isDestructiveAffordance(el.label);
      discoveredAffordances.push({
        id: el.id,
        label: el.label,
        role: (el.role as any) || 'button',
        shortcut: el.shortcut,
        boundingBox: el.bbox,
        capabilityTag,
        isDestructive,
      });
    }

    const supportedUseCases = this.synthesizeSupportedUseCases(category, discoveredAffordances);
    const totalAffordanceCount = discoveredAffordances.length;
    const coverage = totalAffordanceCount > 0 ? Math.min(1.0, Math.round((totalAffordanceCount / 15) * 100) / 100) : 0.0;

    const semanticMap: AppSemanticMap = {
      appId,
      processName,
      category,
      discoveredAffordances,
      supportedUseCases,
      lastMappedTimestamp: Date.now(),
      coverageScore: coverage,
    };

    this.knownAppMaps.set(appId, semanticMap);
    return semanticMap;
  }

  public getSemanticMap(appId: string): AppSemanticMap | undefined {
    return this.knownAppMaps.get(appId);
  }

  public getAllKnownMaps(): AppSemanticMap[] {
    return Array.from(this.knownAppMaps.values());
  }

  public getUnexploredAffordances(appId: string): UIAffordance[] {
    const map = this.knownAppMaps.get(appId);
    if (!map) return [];
    return map.discoveredAffordances.filter(a => !a.isDestructive);
  }

  private inferAppCategory(processName: string, elements: Array<{ label: string }>): AppSemanticMap['category'] {
    const proc = processName.toLowerCase();
    const allLabels = elements.map(e => e.label.toLowerCase()).join(' ');

    if (proc.includes('excel') || proc.includes('calc') || proc.includes('sheet') || allLabels.includes('cell') || allLabels.includes('formula')) {
      return 'spreadsheet';
    }
    if (proc.includes('word') || proc.includes('writer') || proc.includes('docs') || allLabels.includes('paragraph') || allLabels.includes('font')) {
      return 'document_editor';
    }
    if (proc.includes('sap') || proc.includes('saplogon') || proc.includes('erp') || allLabels.includes('transaction') || allLabels.includes('mandant')) {
      return 'erp_sap';
    }
    if (proc.includes('chrome') || proc.includes('edge') || proc.includes('firefox') || allLabels.includes('address bar') || allLabels.includes('url')) {
      return 'browser';
    }
    if (proc.includes('cad') || proc.includes('nx') || proc.includes('inventor') || proc.includes('solid') || allLabels.includes('mesh') || allLabels.includes('extrude')) {
      return 'cad_engineering';
    }
    return 'generic_desktop';
  }

  private inferCapabilityTag(label: string, role: string): string {
    const l = label.toLowerCase();
    if (l.includes('export') || l.includes('save as') || l.includes('pdf')) return 'export';
    if (l.includes('save') || l.includes('speichern')) return 'save';
    if (l.includes('print') || l.includes('drucken')) return 'print';
    if (l.includes('search') || l.includes('find') || l.includes('filter')) return 'search_filter';
    if (l.includes('new') || l.includes('create') || l.includes('anlegen')) return 'create_record';
    if (role === 'text_input') return 'data_entry';
    if (role === 'table') return 'tabular_view';
    return 'navigate';
  }

  private isDestructiveAffordance(label: string): boolean {
    const l = label.toLowerCase();
    return l.includes('delete') || l.includes('löschen') || l.includes('drop') || l.includes('purge') || l.includes('format') || l.includes('exit');
  }

  private synthesizeSupportedUseCases(category: AppSemanticMap['category'], affordances: UIAffordance[]): string[] {
    const tags = new Set(affordances.map(a => a.capabilityTag));
    const useCases: string[] = [];

    if (tags.has('export')) useCases.push('Export reports and documents (PDF/CSV)');
    if (tags.has('create_record') && tags.has('save')) useCases.push('Create and persist new business records');
    if (tags.has('search_filter')) useCases.push('Query, filter, and inspect data records');
    if (tags.has('data_entry')) useCases.push('Automated batch form field input');

    if (category === 'spreadsheet') {
      useCases.push('Tabular data analysis and formula calculation');
    } else if (category === 'document_editor') {
      useCases.push('Document drafting, formatting, and report publishing');
    } else if (category === 'erp_sap') {
      useCases.push('Enterprise transaction execution and master data management');
    }

    return useCases;
  }
}
