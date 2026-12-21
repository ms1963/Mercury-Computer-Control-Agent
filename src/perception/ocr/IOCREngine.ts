export interface OCROutputItem {
  text: string;
  box: {
    xmin: number;
    ymin: number;
    xmax: number;
    ymax: number;
  };
  confidence: number;
}

export interface OCRResult {
  items: OCROutputItem[];
  fullText: string;
}

export interface IOCREngine {
  recognize(imageBuffer: Buffer): Promise<OCRResult>;
}
