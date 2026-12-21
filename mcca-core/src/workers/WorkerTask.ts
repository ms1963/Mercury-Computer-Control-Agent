export type WorkerTaskType =
  | 'perception_analyze'
  | 'perceptual_hash'
  | 'ocr_extract'
  | 'doc_search'
  | 'audit_crypto_hash';

export interface WorkerTaskMessage<T = any> {
  id: string;
  type: WorkerTaskType;
  payload: T;
}

export interface WorkerTaskResult<T = any> {
  id: string;
  success: boolean;
  data?: T;
  error?: string;
  durationMs: number;
}
