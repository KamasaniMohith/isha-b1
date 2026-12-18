export type CircuitBreakerState = "CLOSED" | "OPEN" | "HALF_OPEN";

export type CircuitBreakerSnapshot = {
  readonly state: CircuitBreakerState;
  readonly consecutiveOutageErrors: number;
  readonly recentCallCount: number;
};

export class ProviderCircuitBreaker {
  private state: CircuitBreakerState = "CLOSED";
  private consecutiveOutageErrors = 0;
  private recentOutcomes: readonly boolean[] = [];
  private openedAtMs: number | null = null;
  private probeInFlight = false;
  private readonly options: {
    readonly consecutiveFailureThreshold?: number;
    readonly outageRateThreshold?: number;
    readonly recentCallWindow?: number;
    readonly cooldownMs?: number;
    readonly now?: () => number;
  };

  constructor(
    options: {
      readonly consecutiveFailureThreshold?: number;
      readonly outageRateThreshold?: number;
      readonly recentCallWindow?: number;
      readonly cooldownMs?: number;
      readonly now?: () => number;
    } = {},
  ) {
    this.options = options;
  }

  getSnapshot(): CircuitBreakerSnapshot {
    return {
      state: this.state,
      consecutiveOutageErrors: this.consecutiveOutageErrors,
      recentCallCount: this.recentOutcomes.length,
    };
  }

  canExecute(): boolean {
    if (this.state === "CLOSED") return true;
    if (this.state === "HALF_OPEN") {
      if (this.probeInFlight) return false;
      this.probeInFlight = true;
      return true;
    }

    const cooldownMs = this.options.cooldownMs ?? 60_000;
    const now = (this.options.now ?? Date.now)();
    if (this.openedAtMs !== null && now - this.openedAtMs >= cooldownMs) {
      this.state = "HALF_OPEN";
      this.probeInFlight = true;
      return true;
    }
    return false;
  }

  recordOutage(): void {
    if (this.state === "HALF_OPEN") {
      this.probeInFlight = false;
      this.open();
      return;
    }
    this.consecutiveOutageErrors += 1;
    this.recentOutcomes = [...this.recentOutcomes, true].slice(
      -(this.options.recentCallWindow ?? 10),
    );
    this.tripIfNeeded();
  }

  recordSuccess(): void {
    this.consecutiveOutageErrors = 0;
    this.probeInFlight = false;
    this.recentOutcomes = [...this.recentOutcomes, false].slice(
      -(this.options.recentCallWindow ?? 10),
    );
    if (this.state === "HALF_OPEN" || this.state === "OPEN") {
      this.state = "CLOSED";
      this.openedAtMs = null;
    }
  }

  recordNonOutage(): void {
    if (this.state === "HALF_OPEN") this.probeInFlight = false;
  }

  private tripIfNeeded(): void {
    const consecutiveThreshold = this.options.consecutiveFailureThreshold ?? 5;
    if (this.consecutiveOutageErrors >= consecutiveThreshold) {
      this.open();
      return;
    }

    const recentWindow = this.options.recentCallWindow ?? 10;
    if (this.recentOutcomes.length >= recentWindow) {
      const outageCount = this.recentOutcomes.filter(Boolean).length;
      const outageRate = outageCount / this.recentOutcomes.length;
      if (outageRate >= (this.options.outageRateThreshold ?? 0.5)) this.open();
    }
  }

  private open(): void {
    this.state = "OPEN";
    this.openedAtMs = (this.options.now ?? Date.now)();
  }
}
