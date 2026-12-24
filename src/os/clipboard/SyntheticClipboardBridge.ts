import { SystemClipboard } from './SystemClipboard.ts';

export interface ClipboardTablePayload {
  format: 'tsv' | 'csv';
  rowCount: number;
  columnCount: number;
  data: string;
}

/**
 * Clipboard table bridge.
 * Encodes/decodes 2D tables as TSV/CSV (injectTable/readTable work on a local buffer) and moves
 * them through the REAL OS clipboard with copyTableToSystem()/readTableFromSystem(), so a table can
 * be pasted into a spreadsheet with one Ctrl+V instead of typing cell by cell.
 */
export class SyntheticClipboardBridge {
  private clipboardBuffer: string = '';
  private mimeType: string = 'text/plain';
  private readonly system: SystemClipboard;

  constructor(system: SystemClipboard = new SystemClipboard()) {
    this.system = system;
  }

  /** Encodes the table and writes it to the OS clipboard (xclip/xsel/wl-copy, pbcopy, Set-Clipboard). */
  public async copyTableToSystem(matrix: (string | number)[][], format: 'tsv' | 'csv' = 'tsv'): Promise<ClipboardTablePayload> {
    const payload = this.injectTable(matrix, format);
    await this.system.writeText(payload.data);
    return payload;
  }

  /** Reads the OS clipboard and parses it as a table. */
  public async readTableFromSystem(format: 'tsv' | 'csv' = 'tsv'): Promise<string[][]> {
    this.clipboardBuffer = await this.system.readText();
    return this.readTable(format);
  }

  /**
   * Encodes a 2D matrix into native clipboard TSV or CSV format.
   */
  public injectTable(matrix: (string | number)[][], format: 'tsv' | 'csv' = 'tsv'): ClipboardTablePayload {
    const delimiter = format === 'tsv' ? '\t' : ',';
    const rows = matrix.map(row =>
      row
        .map(cell => {
          const str = String(cell);
          if (format === 'csv' && (str.includes(',') || str.includes('"') || str.includes('\n'))) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        })
        .join(delimiter)
    );

    this.clipboardBuffer = rows.join('\r\n');
    this.mimeType = format === 'tsv' ? 'text/tab-separated-values' : 'text/csv';

    return {
      format,
      rowCount: matrix.length,
      columnCount: matrix[0]?.length || 0,
      data: this.clipboardBuffer,
    };
  }

  /**
   * Reads structured table from the clipboard buffer.
   */
  public readTable(format: 'tsv' | 'csv' = 'tsv'): string[][] {
    if (!this.clipboardBuffer) return [];

    const delimiter = format === 'tsv' ? '\t' : ',';
    const lines = this.clipboardBuffer.split(/\r?\n/).filter(line => line.trim().length > 0);

    return lines.map(line => line.split(delimiter));
  }

  public getRawBuffer(): string {
    return this.clipboardBuffer;
  }

  public setRawBuffer(text: string): void {
    this.clipboardBuffer = text;
  }
}
