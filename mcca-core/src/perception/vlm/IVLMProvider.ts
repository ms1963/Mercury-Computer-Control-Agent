export interface VLMGroundingRequest {
  screenshot: Buffer;
  mimeType?: string;
  targetDescription: string;
  displayBounds?: { width: number; height: number };
}

export interface VLMGroundingResponse {
  x: number;
  y: number;
  confidence: number;
  label: string;
  reasoning?: string;
}

export interface VLMWindowAnalysisRequest {
  screenshot: Buffer;
  windowTitle?: string;
}

export interface VLMWindowAnalysisResponse {
  summary: string;
  detectedElements: Array<{
    label: string;
    role: string;
    coordinates: { x: number; y: number };
    confidence: number;
  }>;
}

export interface IVLMProvider {
  getProviderName(): string;
  groundTarget(request: VLMGroundingRequest): Promise<VLMGroundingResponse>;
  analyzeWindow(request: VLMWindowAnalysisRequest): Promise<VLMWindowAnalysisResponse>;
}
