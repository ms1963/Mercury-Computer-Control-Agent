import { describe, test } from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { PassThrough } from 'node:stream';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  GlobalStopHotkey,
  hotkeyFromEnv,
  macHotkeyScript,
  parseX11Keyboards,
  X11HotkeyTracker,
  parseHotkey,
  windowsHotkeyScript,
} from '../../src/safety/GlobalStopHotkey.ts';
import { EmergencyKillSwitch } from '../../src/safety/EmergencyKillSwitch.ts';
import { parseXmodmap } from '../../src/learning/observation/X11InputObserver.ts';
import { DocVectorStore } from '../../src/learning/embeddings/DocVectorStore.ts';
import { DocRAGRetriever } from '../../src/learning/multimodal/DocRAGRetriever.ts';
import type { EmbeddingProvider } from '../../src/learning/embeddings/EmbeddingProvider.ts';
import type { CommandExecutor } from '../../src/os/native/CommandRunner.ts';

const XMODMAP = fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'xmodmap_pke_us.txt'), 'utf8');
const keymap = parseXmodmap(XMODMAP);

/** Fake child process (test-only) that records how it was started and lets the test write its stdout. */
function fakeProcess() {
  const calls: Array<{ cmd: string; args: string[] }> = [];
  let current: (EventEmitter & { stdout: PassThrough; stderr: PassThrough; killed: boolean }) | null = null;
  const spawnProcess = (cmd: string, args: string[]) => {
    calls.push({ cmd, args });
    const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), killed: false, unref() {} }) as any;
    p.kill = () => {
      p.killed = true;
      return true;
    };
    current = p;
    return p as ChildProcess;
  };
  return { calls, spawnProcess, get proc() { return current!; } };
}

const xmodmapExecutor: CommandExecutor = async (cmd, args) => {
  assert.strictEqual(cmd, 'xmodmap');
  assert.deepStrictEqual(args, ['-pke']);
  return { stdout: XMODMAP, stderr: '', exitCode: 0 };
};

describe('Global emergency-stop hotkey', () => {
  test('parses combinations and the MCCA_STOP_HOTKEY setting', () => {
    assert.deepStrictEqual(parseHotkey('ctrl+alt+esc'), { modifiers: ['ctrl', 'alt'], key: 'escape', label: 'Ctrl+Alt+Escape' });
    assert.strictEqual(parseHotkey('Shift + Super + F12').label, 'Shift+Super+F12');
    assert.strictEqual(parseHotkey('Cmd+Option+q').label, 'Alt+Super+Q');
    assert.throws(() => parseHotkey('Escape'), /at least one modifier/);
    assert.throws(() => parseHotkey('Hyper+Escape'), /unknown modifier/);
    assert.throws(() => parseHotkey('Ctrl+Tab'), /unsupported key/);
    assert.strictEqual(hotkeyFromEnv({})?.label, 'Ctrl+Alt+Escape');
    assert.strictEqual(hotkeyFromEnv({ MCCA_STOP_HOTKEY: 'off' }), null);
    assert.strictEqual(hotkeyFromEnv({ MCCA_STOP_HOTKEY: 'Ctrl+Shift+F9' })?.label, 'Ctrl+Shift+F9');
  });

  test('X11: keyboards from `xinput list --short`, combination tracked across key press/release lines', () => {
    const listing = [
      '⎡ Virtual core pointer                    \tid=2\t[master pointer  (3)]',
      '⎣ Virtual core keyboard                   \tid=3\t[master keyboard (2)]',
      '    ↳ Virtual core XTEST keyboard             \tid=5\t[slave  keyboard (3)]',
      '    ↳ Power Button                            \tid=8\t[slave  keyboard (3)]',
      '    ↳ AT Translated Set 2 keyboard            \tid=12\t[slave  keyboard (3)]',
    ].join('\n');
    assert.deepStrictEqual(parseX11Keyboards(listing), [{ id: 5, name: 'Virtual core XTEST keyboard' }, { id: 12, name: 'AT Translated Set 2 keyboard' }]);

    const t = new X11HotkeyTracker(parseHotkey('Ctrl+Alt+Escape'), keymap);
    assert.strictEqual(t.push('12', 'key press   37 \nkey press   9 \nkey release 9 \nkey release 37 \n'), 0, 'Ctrl+Escape');
    assert.strictEqual(t.push('12', 'key press   37 \nkey press   64 \nkey press   9 \n'), 1, 'Ctrl+Alt+Escape');
    assert.strictEqual(t.push('12', 'key press   9 \n'), 0, 'auto-repeat does not fire twice');
    assert.strictEqual(t.push('12', 'key release 9 \nkey release 64 \nkey release 37 \n'), 0);
    assert.strictEqual(t.push('12', 'key press   50 \nkey press   37 \nkey press   64 \nkey press   9 \n'), 0, 'extra Shift');
    // Modifiers on one keyboard, Escape on another; output split across chunks.
    const t2 = new X11HotkeyTracker(parseHotkey('Ctrl+Alt+Escape'), keymap);
    t2.push('12', 'key press   37 \nkey pre');
    t2.push('12', 'ss   64 \n');
    assert.strictEqual(t2.push('5', 'key press   9 \n'), 1);
  });

  test('Linux: one `xinput test <id>` per keyboard; trips the kill switch on the combo only', async () => {
    const fake = fakeProcess();
    const executor: CommandExecutor = async (cmd, args) => {
      if (cmd === 'xmodmap') return xmodmapExecutor(cmd, args);
      assert.deepStrictEqual([cmd, ...args], ['xinput', 'list', '--short']);
      return { stdout: '    ↳ Virtual core XTEST keyboard \tid=5\t[slave  keyboard (3)]\n', stderr: '', exitCode: 0 };
    };
    const ks = new EmergencyKillSwitch({ stopFile: null, handleSignals: false, hotkey: { platform: 'linux', env: { DISPLAY: ':0' }, executor, spawnProcess: fake.spawnProcess } });
    ks.arm();
    const st = await ks.hotkeyReady();
    assert.deepStrictEqual(st, { active: true, combo: 'Ctrl+Alt+Escape' });
    assert.deepStrictEqual(fake.calls, [{ cmd: 'xinput', args: ['test', '5'] }]);
    fake.proc.stdout.write('key press   37 \nkey press   9 \nkey release 9 \nkey release 37 \n');
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(ks.isEmergencyStopped(), false);
    fake.proc.stdout.write('key press   37 \nkey press   64 \nkey press   9 \n');
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(ks.isEmergencyStopped(), true);
    assert.match(ks.getKillReason()!, /hotkey Ctrl\+Alt\+Escape/);
    ks.disarm();
    assert.strictEqual(fake.proc.killed, true, 'listener process is stopped when the task ends');
  });

  test('Linux without DISPLAY or with an early-exiting listener reports why it is not active', async () => {
    const noDisplay = await new GlobalStopHotkey({ platform: 'linux', env: {}, executor: xmodmapExecutor }).start();
    assert.strictEqual(noDisplay.active, false);
    assert.match(noDisplay.reason!, /DISPLAY/);

    const fake = fakeProcess();
    const listExecutor: CommandExecutor = async (cmd, args) =>
      cmd === 'xmodmap' ? xmodmapExecutor(cmd, args) : { stdout: '  ↳ kbd \tid=7\t[slave  keyboard (3)]\n', stderr: '', exitCode: 0 };
    const hk = new GlobalStopHotkey({ platform: 'linux', env: { DISPLAY: ':0' }, executor: listExecutor, spawnProcess: fake.spawnProcess });
    const pending = hk.start();
    setImmediate(() => {
      fake.proc.stderr.write('Unable to connect to X server');
      setImmediate(() => fake.proc.emit('exit', 1));
    });
    const st = await pending;
    assert.strictEqual(st.active, false);
    assert.match(st.reason!, /xinput exited \(code 1\)/);
    assert.strictEqual(hk.isRunning(), false);
  });

  test('disabled with MCCA_STOP_HOTKEY=off starts nothing', async () => {
    const fake = fakeProcess();
    const st = await new GlobalStopHotkey({ platform: 'linux', env: { DISPLAY: ':0', MCCA_STOP_HOTKEY: 'off' }, executor: xmodmapExecutor, spawnProcess: fake.spawnProcess }).start();
    assert.strictEqual(st.active, false);
    assert.match(st.reason!, /disabled/);
    assert.strictEqual(fake.calls.length, 0);
  });

  test('Windows: exact PowerShell command and GetAsyncKeyState script; trigger after ready', async () => {
    const combo = parseHotkey('Ctrl+Alt+Escape');
    const script = windowsHotkeyScript(combo);
    assert.match(script, /GetAsyncKeyState/);
    assert.match(script, /\$vks=@\(17,18,27\)/);
    const fake = fakeProcess();
    const hk = new GlobalStopHotkey({ platform: 'win32', env: {}, spawnProcess: fake.spawnProcess });
    let fired = 0;
    hk.on('trigger', () => fired++);
    const pending = hk.start();
    fake.proc.stdout.write('MCCA_HOTKEY_READY\r\n');
    assert.strictEqual((await pending).active, true);
    const { cmd, args } = fake.calls[0];
    assert.strictEqual(cmd, 'powershell.exe');
    assert.deepStrictEqual(args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand']);
    assert.strictEqual(Buffer.from(args[5], 'base64').toString('utf16le'), script);
    fake.proc.stdout.write('MCCA_HOTKEY\r\n');
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(fired, 1);
    hk.stop();
    assert.strictEqual(fake.proc.killed, true);
  });

  test('macOS: osascript JXA polls CoreGraphics with the right flags and key code', async () => {
    const script = macHotkeyScript(parseHotkey('Ctrl+Alt+Escape'));
    assert.match(script, /CGEventSourceFlagsState\(0\) & 1966080/);
    assert.match(script, /f === 786432 && \$\.CGEventSourceKeyState\(0, 53\)/);
    const fake = fakeProcess();
    const hk = new GlobalStopHotkey({ platform: 'darwin', env: {}, spawnProcess: fake.spawnProcess });
    const pending = hk.start();
    fake.proc.stdout.write('MCCA_HOTKEY_READY\n');
    assert.strictEqual((await pending).active, true);
    assert.deepStrictEqual(fake.calls[0].args.slice(0, 3), ['-l', 'JavaScript', '-e']);
    hk.stop();
  });

  test('stop() during start leaves no listener behind', async () => {
    const fake = fakeProcess();
    const hk = new GlobalStopHotkey({ platform: 'win32', env: {}, spawnProcess: fake.spawnProcess });
    const pending = hk.start();
    hk.stop();
    fake.proc.stdout.write('MCCA_HOTKEY_READY\n');
    const st = await pending;
    assert.strictEqual(st.active, false);
    assert.strictEqual(fake.proc.killed, true);
    assert.strictEqual(hk.isRunning(), false);
  });

  const haveX = (() => {
    if (process.platform !== 'linux' || !process.env.DISPLAY) return false;
    try {
      for (const b of ['xinput', 'xmodmap', 'xdotool']) execFileSync('which', [b], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  /** Private Xvfb so key presses of parallel test files on the shared display cannot interfere. */
  async function privateDisplay(): Promise<ChildProcess | undefined> {
    if (spawnSync('which', ['Xvfb'], { stdio: 'ignore' }).status !== 0) return undefined;
    for (let n = 160; n < 180; n++) {
      if (fs.existsSync(`/tmp/.X11-unix/X${n}`) || fs.existsSync(`/tmp/.X${n}-lock`)) continue;
      const server = spawn('Xvfb', [`:${n}`, '-screen', '0', '800x600x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
      for (let i = 0; i < 50; i++) {
        await new Promise((r) => setTimeout(r, 100));
        if (fs.existsSync(`/tmp/.X11-unix/X${n}`)) {
          process.env.DISPLAY = `:${n}`;
          await new Promise((r) => setTimeout(r, 200));
          return server;
        }
      }
      server.kill();
    }
    return undefined;
  }

  test('LIVE X11: pressing Ctrl+Alt+Escape (xdotool) trips the real kill switch', { skip: haveX ? false : 'needs Linux with DISPLAY, xinput, xmodmap and xdotool', timeout: 30000 }, async (t) => {
    const xvfb = await privateDisplay();
    t.after(() => xvfb?.kill());
    const ks = new EmergencyKillSwitch({ stopFile: null, handleSignals: false, hotkey: { env: { ...process.env, MCCA_STOP_HOTKEY: '' } } });
    ks.arm();
    try {
      const st = await ks.hotkeyReady();
      assert.strictEqual(st.active, true, st.reason);
      execFileSync('xdotool', ['key', 'ctrl+Escape']);
      await new Promise((r) => setTimeout(r, 400));
      assert.strictEqual(ks.isEmergencyStopped(), false, 'a different combination must not stop the agent');
      execFileSync('xdotool', ['key', 'ctrl+alt+Escape']);
      for (let i = 0; i < 40 && !ks.isEmergencyStopped(); i++) await new Promise((r) => setTimeout(r, 50));
      assert.strictEqual(ks.isEmergencyStopped(), true);
    } finally {
      ks.disarm();
    }
  });
});

/** Deterministic test-only embedder: letter histogram. Counts how many texts it embedded. */
class LetterEmbedder implements EmbeddingProvider {
  public calls = 0;
  public texts = 0;
  public readonly name: string;
  private readonly dim: number;
  private readonly fail: boolean;
  constructor(name = 'letters-26', dim = 26, fail = false) {
    this.name = name;
    this.dim = dim;
    this.fail = fail;
  }
  async embed(texts: string[]): Promise<number[][]> {
    if (this.fail) throw new Error('provider down');
    this.calls++;
    this.texts += texts.length;
    return texts.map((t) => {
      const v = new Array(this.dim).fill(0);
      for (const ch of t.toLowerCase()) {
        const i = ch.charCodeAt(0) - 97;
        if (i >= 0 && i < 26) v[i % this.dim]++;
      }
      return v;
    });
  }
}

const MANUAL = '# Printing\nzzz zebra zoo pizza\n1. Open the print dialog\n\n# Saving\nsave save save the file\n- Press Ctrl+S\n';

describe('Document search with SQLite-stored embeddings', () => {
  const tmpDb = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcca-rag-')), 'rag.sqlite');

  test('vectors persist across reopen; unchanged chunks are not embedded again', async () => {
    const db = tmpDb();
    const e1 = new LetterEmbedder();
    const s1 = new DocVectorStore(db);
    const r1 = new DocRAGRetriever({ embeddings: e1, store: s1 });
    assert.strictEqual(await r1.ingestManual('manual', 'Manual', MANUAL), 2);
    assert.strictEqual(r1.getEmbeddedCount(), 2);
    s1.close();

    const s2 = new DocVectorStore(db);
    const stored = s2.all();
    assert.strictEqual(stored.length, 2);
    assert.strictEqual(stored[0].model, 'letters-26');
    assert.strictEqual(stored[0].vector?.length, 26);
    const e2 = new LetterEmbedder();
    const r2 = new DocRAGRetriever({ embeddings: e2, store: s2 });
    await r2.ingestManual('manual', 'Manual', MANUAL);
    assert.strictEqual(r2.getEmbeddedCount(), 0, 'same content: no new embedding call');
    const res = await r2.queryManual('zebra pizza zoo', 1);
    assert.strictEqual(res[0].method, 'embedding');
    assert.strictEqual(res[0].chunk.section, 'Printing');
    assert.strictEqual(e2.texts, 1, 'only the query was embedded');

    // Change one section: exactly one chunk is re-embedded; remove one: it is pruned.
    await r2.ingestManual('manual', 'Manual', MANUAL.replace('save save save', 'store store store'));
    assert.strictEqual(r2.getEmbeddedCount(), 1);
    await r2.ingestManual('manual', 'Manual', '# Printing\nzzz zebra zoo pizza\n1. Open the print dialog\n');
    assert.strictEqual(s2.count(), 1);
    assert.strictEqual(r2.getIndexedChunkCount(), 1);
    s2.close();
  });

  test('a different embedding model or dimension re-embeds stored chunks instead of mixing vector spaces', async () => {
    const db = tmpDb();
    const s1 = new DocVectorStore(db);
    await new DocRAGRetriever({ embeddings: new LetterEmbedder('letters-26'), store: s1 }).ingestManual('m', 'M', MANUAL);
    s1.close();
    const s2 = new DocVectorStore(db);
    const e = new LetterEmbedder('letters-8', 8);
    const r = new DocRAGRetriever({ embeddings: e, store: s2 });
    const res = await r.queryManual('save the file', 1);
    assert.strictEqual(res[0].method, 'embedding');
    assert.strictEqual(e.texts, 3, '2 stored chunks re-embedded + 1 query');
    assert.ok(s2.all().every((c) => c.model === 'letters-8' && c.vector?.length === 8));
    s2.close();
  });

  test('provider failure is reported and search is labelled lexical (no fake vectors)', async () => {
    const db = tmpDb();
    const store = new DocVectorStore(db);
    const r = new DocRAGRetriever({ embeddings: new LetterEmbedder('down', 26, true), store });
    await r.ingestManual('m', 'M', MANUAL);
    assert.match(r.getLastError()!, /provider down/);
    assert.ok(store.all().every((c) => c.vector === null && c.model === null), 'text stored, no vector');
    const res = await r.queryManual('save the file', 1);
    assert.strictEqual(res[0].method, 'lexical');
    assert.strictEqual(res[0].chunk.section, 'Saving');
    store.close();
  });
});
