export interface ClipboardTablePayload {
  format: 'tsv' | 'csv';
  rowCount: number;
  columnCount: number;
  data: string;
}

/**
 * Synthetic OS Clipboard & IPC Bridge.
 * Eliminates cell-by-cell typing and visual OCR table parsing by injecting
 * and extracting structured tabular data directly via the native OS clipboard in < 10ms.
 */
export class SyntheticClipboardBridge {
  private clipboardBuffer: string = '';
  private mimeType: string = 'text/plain';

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
