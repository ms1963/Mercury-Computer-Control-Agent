import type { WindowInfo, ScreenCapture } from '../types/perception.ts';

export interface WindowArchetype {
  archetypeId: string;          // e.g. "word_save_as_modal"
  titlePattern: RegExp;
  typicalElements: string[];    // Expected visual labels or roles
  isModal: boolean;
  stateSignature: string;       // Structural hash or pHash snippet
  discoveryTimestamp: number;
  interactionCount: number;
}

export interface AppProfile {
  appIdentifier: string;        // e.g. "winword.exe" or "Word"
  processName: string;          // e.g. "Microsoft Word"
  knownWindowArchetypes: Map<string, WindowArchetype>;
  frequentShortcuts: Map<string, string>; // Intent -> KeyCombination
  averageActionLatencyMs: number;
  totalInteractions: number;
}

export class AppProfiler {
  private profiles = new Map<string, AppProfile>();

  public profileWindow(window: WindowInfo, capture: ScreenCapture): WindowArchetype {
    const appId = window.processName || window.title.split(' - ').pop() || 'unknown_app';
    let profile = this.profiles.get(appId);

    if (!profile) {
      profile = {
        appIdentifier: appId,
        processName: window.processName || window.title,
        knownWindowArchetypes: new Map(),
        frequentShortcuts: new Map([
          ['save', 'Ctrl+S'],
          ['open', 'Ctrl+O'],
          ['close', 'Alt+F4'],
          ['find', 'Ctrl+F'],
          ['select_all', 'Ctrl+A'],
        ]),
        averageActionLatencyMs: 200,
        totalInteractions: 0,
      };
      this.profiles.set(appId, profile);
    }

    profile.totalInteractions++;

    const archetypeId = this.computeArchetypeId(window, capture);
    let archetype = profile.knownWindowArchetypes.get(archetypeId);

    if (!archetype) {
      const isModal =
        window.title.toLowerCase().includes('save') ||
        window.title.toLowerCase().includes('dialog') ||
        window.title.toLowerCase().includes('confirm') ||
        window.title.toLowerCase().includes('alert');

      archetype = {
        archetypeId,
        titlePattern: new RegExp(window.title.replace(/[0-9]/g, '\\d'), 'i'),
        typicalElements: capture.accessibilityNodes?.map(n => n.name).filter(Boolean) as string[] || [],
        isModal,
        stateSignature: (capture.pHash || capture.perceptualHash || '00000000').slice(0, 8),
        discoveryTimestamp: Date.now(),
        interactionCount: 1,
      };
      profile.knownWindowArchetypes.set(archetypeId, archetype);
    } else {
      archetype.interactionCount++;
    }

    return archetype;
  }

  public recordInteractionLatency(appId: string, latencyMs: number): void {
    const profile = this.profiles.get(appId);
    if (profile) {
      // Moving average update
      profile.averageActionLatencyMs = Math.round(
        0.8 * profile.averageActionLatencyMs + 0.2 * latencyMs
      );
    }
  }

  public registerShortcut(appId: string, intent: string, shortcut: string): void {
    let profile = this.profiles.get(appId);
    if (!profile) {
      profile = {
        appIdentifier: appId,
        processName: appId,
        knownWindowArchetypes: new Map(),
        frequentShortcuts: new Map(),
        averageActionLatencyMs: 200,
        totalInteractions: 0,
      };
      this.profiles.set(appId, profile);
    }
    profile.frequentShortcuts.set(intent, shortcut);
  }

  public getProfile(appId: string): AppProfile | undefined {
    return this.profiles.get(appId);
  }

  public getAllProfiles(): AppProfile[] {
    return Array.from(this.profiles.values());
  }

  private computeArchetypeId(window: WindowInfo, capture: ScreenCapture): string {
    const app = (window.processName || window.title.split(' - ').pop() || 'app')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '_');
    const sanitizedTitle = window.title.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const hashPrefix = (capture.pHash || capture.perceptualHash || '000000').slice(0, 6);
    return `${app}_${sanitizedTitle}_${hashPrefix}`;
  }
}
