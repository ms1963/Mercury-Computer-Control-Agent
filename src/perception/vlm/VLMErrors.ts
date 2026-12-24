/** Raised when a vision model cannot be asked or gives no usable answer. MCCA never substitutes an invented result. */
export class VLMUnavailableError extends Error {
  constructor(provider: string, detail: string) {
    super(`${provider}: ${detail}`);
    this.name = 'VLMUnavailableError';
  }
}
