export class ApiProblem extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryable = false) {
    super(message);
  }
  get kind() {
    if (this.code === "ai_not_configured") return "not_configured";
    if (this.code === "ai_busy") return "rate_limited";
    return "provider";
  }
}
