export interface WindowHandleInfo {
  handle: string | number;
  title: string;
  pid: number;
  bounds: { x: number; y: number; width: number; height: number };
}

export interface INativeOSBinding {
  readonly platform: 'win32' | 'darwin' | 'linux';
  readonly isCompiledNative: boolean;

  isAvailable(): boolean;
  sendMouseMove(x: number, y: number): Promise<boolean>;
  sendMouseButton(button: 'left' | 'right' | 'middle', down: boolean): Promise<boolean>;
  sendKeyInput(keyCode: number, down: boolean, modifiers?: number[]): Promise<boolean>;
  sendTextUnicode(text: string): Promise<boolean>;
  enumerateWindowHandles(): Promise<WindowHandleInfo[]>;
  captureScreenRaw(displayId?: string): Promise<{ width: number; height: number; buffer: Buffer } | null>;
}
