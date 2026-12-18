export interface DetentionMeterCallbacks {
  onCountdownTick: (remainingSec: number) => void;
  onFreeTimeExpired: () => Promise<void> | void;
  onDetentionTick: (tickNumber: number) => Promise<void>;
  onCapReached: (maxTicks: number) => void;
  onError: (err: Error) => void;
}

export interface DetentionMeterOptions {
  freeTimeSec: number;
  tickIntervalMs: number;
  maxTicks: number;
  countdownStepMs?: number;
  /** Ticks already sent before a server restart, so numbering and the cap carry on. */
  ticksAlreadySent?: number;
}

/**
 * Deterministic, race-free dock free-time & detention stream scheduler.
 * Guarantees ticks execute strictly serially (no overlapping Fiber keysend RPCs)
 * and halts instantaneously on POD settlement, cancellation, or cap reached.
 */
export class DetentionMeter {
  private sessions = new Map<
    string,
    {
      timer: NodeJS.Timeout | null;
      stopped: boolean;
      inFlightTick: boolean;
      ticksSent: number;
    }
  >();

  isRunning(loadId: string): boolean {
    const s = this.sessions.get(loadId);
    return Boolean(s && !s.stopped);
  }

  start(loadId: string, options: DetentionMeterOptions, callbacks: DetentionMeterCallbacks): void {
    this.stop(loadId);

    const session = {
      timer: null as NodeJS.Timeout | null,
      stopped: false,
      inFlightTick: false,
      ticksSent: options.ticksAlreadySent ?? 0,
    };
    this.sessions.set(loadId, session);

    const stepMs = options.countdownStepMs ?? 1000;
    let remaining = Math.max(0, options.freeTimeSec);

    const beginDetentionPhase = async () => {
      if (session.stopped) return;
      try {
        await callbacks.onFreeTimeExpired();
      } catch (err) {
        callbacks.onError(err as Error);
        this.stop(loadId);
        return;
      }

      const fireTick = async () => {
        if (session.stopped || session.inFlightTick) return;
        if (session.ticksSent >= options.maxTicks) {
          this.stop(loadId);
          callbacks.onCapReached(options.maxTicks);
          return;
        }
        session.inFlightTick = true;
        const nextTickNumber = session.ticksSent + 1;
        try {
          await callbacks.onDetentionTick(nextTickNumber);
          if (!session.stopped) {
            session.ticksSent = nextTickNumber;
          }
        } catch (err) {
          callbacks.onError(err as Error);
          this.stop(loadId);
        } finally {
          session.inFlightTick = false;
        }
      };

      // Emit tick #1 immediately upon free-time expiry, then every tickIntervalMs
      await fireTick();
      if (session.stopped) return;

      session.timer = setInterval(() => {
        void fireTick();
      }, options.tickIntervalMs);
    };

    if (remaining === 0) {
      void beginDetentionPhase();
      return;
    }

    session.timer = setInterval(() => {
      if (session.stopped) return;
      remaining = Math.max(0, remaining - 1);
      callbacks.onCountdownTick(remaining);

      if (remaining === 0) {
        if (session.timer) {
          clearInterval(session.timer);
          session.timer = null;
        }
        void beginDetentionPhase();
      }
    }, stepMs);
  }

  stop(loadId: string): void {
    const session = this.sessions.get(loadId);
    if (!session) return;
    session.stopped = true;
    if (session.timer) {
      clearInterval(session.timer);
      session.timer = null;
    }
    this.sessions.delete(loadId);
  }

  stopAll(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.stop(id);
    }
  }
}
