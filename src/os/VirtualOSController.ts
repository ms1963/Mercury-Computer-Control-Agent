import { BaseOSController } from './BaseOSController.ts';
import { defaultDocumentPath } from '../config/paths.ts';
import type { ActionPrimitive, BoundingBox } from '../types/action.ts';
import type { ScreenCapture, WindowInfo, UIElement } from '../types/perception.ts';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface VirtualAppState {
  id: string;
  name: string;
  windowTitle: string;
  isOpen: boolean;
  isFocused: boolean;
  elements: UIElement[];
  internalState: Record<string, any>;
}

export class VirtualOSController extends BaseOSController {
  public currentMousePosition: { x: number; y: number } = { x: 960, y: 540 };
  public actionHistory: ActionPrimitive[] = [];
  public virtualFilesystem: Map<string, string | Buffer> = new Map();
  public apps: Map<string, VirtualAppState> = new Map();
  public activeWindowId: string | null = null;
  public screenWidth: number = 1920;
  public screenHeight: number = 1080;

  constructor() {
    super();
    this.setupInitialEnvironment();
  }

  private setupInitialEnvironment(): void {
    // Register Default Desktop and Apps
    const desktopElements: UIElement[] = [
      {
        id: 'desktop-taskbar',
        role: 'window',
        label: 'Taskbar',
        box: { ymin: 1040, xmin: 0, ymax: 1080, xmax: 1920 },
        isClickable: false,
        confidence: 0.99
      },
      {
        id: 'start-button',
        role: 'button',
        label: 'Start Menu',
        box: { ymin: 1040, xmin: 0, ymax: 1080, xmax: 48 },
        isClickable: true,
        confidence: 0.98
      }
    ];

    this.apps.set('desktop', {
      id: 'desktop-root',
      name: 'Desktop',
      windowTitle: 'Desktop',
      isOpen: true,
      isFocused: true,
      elements: desktopElements,
      internalState: {}
    });

    this.activeWindowId = 'desktop-root';
  }

  public async initialize(): Promise<void> {
    this.ready = true;
  }

  /** The virtual desktop is a simulation; callers must label results accordingly. */
  public isSimulated(): boolean {
    return true;
  }

  public getPlatform(): string {
    return process.platform;
  }

  public async captureScreen(_region?: BoundingBox): Promise<ScreenCapture> {
    const activeApp = this.getActiveApp();
    const payload = JSON.stringify({
      simulated: true,
      activeApp: activeApp?.name || 'Desktop',
      windowTitle: activeApp?.windowTitle || 'Desktop',
      elements: activeApp?.elements || [],
      mouse: this.currentMousePosition
    });

    const buffer = Buffer.from(payload, 'utf-8');
    const perceptualHash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);

    return {
      buffer,
      width: this.screenWidth,
      height: this.screenHeight,
      timestamp: Date.now(),
      perceptualHash
    };
  }

  public async captureActiveWindow(): Promise<{ capture: ScreenCapture; window: WindowInfo }> {
    const app = this.getActiveApp();
    const windowInfo: WindowInfo = {
      id: app?.id || 'desktop-root',
      title: app?.windowTitle || 'Desktop',
      ownerProcess: app?.name || 'explorer.exe',
      bounds: { ymin: 0, xmin: 0, ymax: this.screenHeight, xmax: this.screenWidth },
      isFocused: true
    };
    const capture = await this.captureScreen();
    return { capture, window: windowInfo };
  }

  public async listWindows(): Promise<WindowInfo[]> {
    const openApps = Array.from(this.apps.values()).filter((a) => a.isOpen);
    return openApps.map((a) => ({
      id: a.id,
      title: a.windowTitle,
      ownerProcess: a.name,
      bounds: { ymin: 0, xmin: 0, ymax: this.screenHeight, xmax: this.screenWidth },
      isFocused: a.id === this.activeWindowId
    }));
  }

  public async focusWindow(windowId: string): Promise<boolean> {
    const target = Array.from(this.apps.values()).find((a) => a.id === windowId);
    if (!target) return false;

    for (const app of this.apps.values()) {
      app.isFocused = app.id === windowId;
    }
    this.activeWindowId = windowId;
    return true;
  }

  public async launchApplication(appIdentifier: string, args: string[] = []): Promise<boolean> {
    const normalized = appIdentifier.toLowerCase();
    if (normalized.includes('word') || normalized.includes('winword') || normalized.includes('writer')) {
      return this.launchWordSimulator();
    }
    if (normalized.includes('powerpoint') || normalized.includes('ppt') || normalized.includes('presentation') || normalized.includes('impress')) {
      return this.launchPowerPointSimulator();
    }

    // Generic app launch
    const appId = `app-${crypto.randomUUID().slice(0, 8)}`;
    this.apps.set(appId, {
      id: appId,
      name: appIdentifier,
      windowTitle: `${appIdentifier} - Main Window`,
      isOpen: true,
      isFocused: true,
      elements: [
        {
          id: `${appId}-btn-ok`,
          role: 'button',
          label: 'OK',
          box: { ymin: 500, xmin: 800, ymax: 540, xmax: 900 },
          isClickable: true,
          confidence: 0.95
        }
      ],
      internalState: { args }
    });

    await this.focusWindow(appId);
    return true;
  }

  private launchPowerPointSimulator(): boolean {
    const appId = 'app-powerpoint';
    const pptElements: UIElement[] = [
      {
        id: 'ppt-ribbon',
        role: 'window',
        label: 'Ribbon Toolbar',
        box: { ymin: 40, xmin: 0, ymax: 140, xmax: 1920 },
        isClickable: false,
        confidence: 0.99
      },
      {
        id: 'ppt-template-q1',
        role: 'button',
        label: 'Corporate Strategy Template',
        box: { ymin: 200, xmin: 500, ymax: 380, xmax: 800 },
        isClickable: true,
        confidence: 0.98
      }
    ];

    this.apps.set(appId, {
      id: appId,
      name: 'POWERPNT.EXE',
      windowTitle: 'PowerPoint - Templates',
      isOpen: true,
      isFocused: true,
      elements: pptElements,
      internalState: { stage: 'templates' }
    });

    this.activeWindowId = appId;
    return true;
  }

  private launchWordSimulator(): boolean {
    const appId = 'app-word';
    const wordElements: UIElement[] = [
      {
        id: 'word-ribbon',
        role: 'window',
        label: 'Ribbon Toolbar',
        box: { ymin: 40, xmin: 0, ymax: 140, xmax: 1920 },
        isClickable: false,
        confidence: 0.99
      },
      {
        id: 'tmpl-blank',
        role: 'button',
        label: 'Blank document',
        box: { ymin: 200, xmin: 300, ymax: 350, xmax: 500 },
        isClickable: true,
        confidence: 0.97
      },
      {
        id: 'tmpl-business-letter',
        role: 'button',
        label: 'Business Letter',
        box: { ymin: 200, xmin: 550, ymax: 350, xmax: 750 },
        isClickable: true,
        confidence: 0.98
      },
      {
        id: 'tmpl-search-input',
        role: 'input',
        label: 'Search Templates',
        box: { ymin: 150, xmin: 300, ymax: 185, xmax: 900 },
        isClickable: true,
        confidence: 0.97
      }
    ];

    this.apps.set(appId, {
      id: appId,
      name: 'WINWORD.EXE',
      windowTitle: 'Word - Templates',
      isOpen: true,
      isFocused: true,
      elements: wordElements,
      internalState: {
        stage: 'templates',
        documentText: '',
        currentSavePath: null
      }
    });

    this.activeWindowId = appId;
    return true;
  }

  public async closeApplication(appIdentifier: string): Promise<boolean> {
    for (const [id, app] of this.apps.entries()) {
      if (app.name.toLowerCase().includes(appIdentifier.toLowerCase())) {
        app.isOpen = false;
        app.isFocused = false;
        if (this.activeWindowId === id) {
          this.activeWindowId = 'desktop-root';
          const desktop = this.apps.get('desktop');
          if (desktop) desktop.isFocused = true;
        }
        return true;
      }
    }
    return false;
  }

  public async executeAction(action: ActionPrimitive): Promise<void> {
    this.actionHistory.push(action);
    if (action.type === 'launch_app') {
      if (!(await this.launchApplication(action.app, action.args ?? []))) {
        throw new Error(`Could not start "${action.app}" (not installed or not on PATH?).`);
      }
      return;
    }

    switch (action.type) {
      case 'mouse_move':
        this.currentMousePosition = { x: action.x, y: action.y };
        break;

      case 'mouse_click':
        if (action.x !== undefined && action.y !== undefined) {
          this.currentMousePosition = { x: action.x, y: action.y };
        }
        this.handleVirtualClick(this.currentMousePosition.x, this.currentMousePosition.y);
        break;

      case 'key_type_text':
        this.handleVirtualTyping(action.text);
        break;

      case 'key_press':
        this.handleVirtualKeyPress(action.key, action.modifiers || []);
        break;

      case 'wait':
        await new Promise((resolve) => setTimeout(resolve, Math.min(action.durationMs, 50)));
        break;
    }
  }

  private handleVirtualClick(x: number, y: number): void {
    const activeApp = this.getActiveApp();
    if (!activeApp) return;

    // Find clicked element
    const clicked = activeApp.elements.find(
      (el) => x >= el.box.xmin && x <= el.box.xmax && y >= el.box.ymin && y <= el.box.ymax
    );

    if (!clicked) return;

    if (clicked.id === 'tmpl-business-letter' || clicked.id === 'tmpl-blank') {
      // Transition Word from templates screen to editor screen
      activeApp.windowTitle = 'Document 1 - Word';
      activeApp.internalState.stage = 'editor';
      activeApp.internalState.templateSelected = clicked.label;
      activeApp.elements = [
        {
          id: 'word-editor-pane',
          role: 'input',
          label: 'Document Body Editor',
          box: { ymin: 150, xmin: 200, ymax: 980, xmax: 1720 },
          isClickable: true,
          confidence: 0.99
        },
        {
          id: 'word-btn-save',
          role: 'button',
          label: 'Save',
          box: { ymin: 50, xmin: 50, ymax: 80, xmax: 100 },
          isClickable: true,
          confidence: 0.95
        }
      ];
    } else if (clicked.id === 'word-btn-save' || clicked.id === 'dialog-btn-save-confirm') {
      if (activeApp.internalState.stage === 'save_dialog') {
        this.finalizeSave(activeApp);
      } else {
        this.triggerSaveDialog(activeApp);
      }
    }
  }

  private handleVirtualTyping(text: string): void {
    const activeApp = this.getActiveApp();
    if (!activeApp) return;

    if (activeApp.internalState.stage === 'editor') {
      activeApp.internalState.documentText = (activeApp.internalState.documentText || '') + text;
    } else if (activeApp.internalState.stage === 'save_dialog') {
      activeApp.internalState.pendingSavePath = (activeApp.internalState.pendingSavePath || '') + text;
    }
  }

  private handleVirtualKeyPress(key: string, modifiers: string[]): void {
    const activeApp = this.getActiveApp();
    if (!activeApp) return;

    const isSaveCombo =
      (modifiers.includes('Ctrl') || modifiers.includes('Meta')) &&
      key.toLowerCase() === 's';

    if (isSaveCombo) {
      this.triggerSaveDialog(activeApp);
    } else if (key === 'Enter') {
      if (activeApp.internalState.stage === 'save_dialog') {
        this.finalizeSave(activeApp);
      }
    }
  }

  private triggerSaveDialog(activeApp: VirtualAppState): void {
    activeApp.internalState.stage = 'save_dialog';
    activeApp.windowTitle = 'Save As - Document 1';
    activeApp.elements.push(
      {
        id: 'dialog-file-name-input',
        role: 'input',
        label: 'File name',
        box: { ymin: 600, xmin: 400, ymax: 640, xmax: 1000 },
        isClickable: true,
        confidence: 0.99
      },
      {
        id: 'dialog-btn-save-confirm',
        role: 'button',
        label: 'Save',
        box: { ymin: 600, xmin: 1020, ymax: 640, xmax: 1100 },
        isClickable: true,
        confidence: 0.98
      }
    );
  }

  private finalizeSave(activeApp: VirtualAppState): void {
    const rawPath = activeApp.internalState.pendingSavePath || defaultDocumentPath('mybusinessletter.docx');
    activeApp.internalState.currentSavePath = rawPath;
    activeApp.internalState.stage = 'saved';

    const baseName = path.basename(rawPath);
    activeApp.windowTitle = `${baseName} - Word`;

    // Persist content into virtual filesystem & local workspace if applicable
    const content = activeApp.internalState.documentText || 'Business Letter Body Sample';
    this.virtualFilesystem.set(rawPath, content);

    // Also attempt real file write if directory path is accessible
    try {
      const dir = path.dirname(rawPath);
      if (fs.existsSync(dir)) {
        fs.writeFileSync(rawPath, content, 'utf-8');
      }
    } catch {
      // Ignore OS level directory path variance in virtual tests
    }
  }

  public getActiveApp(): VirtualAppState | undefined {
    if (!this.activeWindowId) return undefined;
    return this.apps.get(this.activeWindowId);
  }
}
