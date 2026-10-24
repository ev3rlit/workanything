/** Keep network changes away from the browser-owned IME DOM until native input settles. */
export class ImeInbox<T> {
  private owners = new Map<symbol, () => boolean>();
  private queue: T[] = [];
  private bytes = 0;
  private exhausted = false;
  private blocking = false;
  private settleTimer?: ReturnType<typeof setTimeout>;
  private deadline?: ReturnType<typeof setTimeout>;
  private poll?: ReturnType<typeof setInterval>;

  constructor(
    private apply: (message: T) => void,
    private resync: () => void,
    private idle: () => void,
    private limits = {
      messages: 512,
      bytes: 8 * 1024 * 1024,
      durationMs: 30000,
      settleMs: 32,
    },
  ) {}

  get held() {
    return this.blocking;
  }
  begin(owner: symbol, active: () => boolean) {
    const first = !this.held;
    this.blocking = true;
    this.owners.set(owner, active);
    clearTimeout(this.settleTimer);
    if (first) {
      this.deadline = setTimeout(() => this.exhaust(), this.limits.durationMs);
      // Recover a missing compositionend only when the public editor reports
      // no live focused composition. Never synthesize or forcibly finish IME.
      this.poll = setInterval(() => {
        if (![...this.owners.values()].some((read) => read())) this.settle();
      }, 250);
    }
  }
  end(owner: symbol, destroyed = false) {
    if (destroyed) this.owners.delete(owner);
    this.settle();
  }
  private settle() {
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      if ([...this.owners.values()].some((read) => read())) return;
      this.owners.clear();
      this.blocking = false;
      clearTimeout(this.deadline);
      clearInterval(this.poll);
      const messages = this.queue;
      this.queue = [];
      this.bytes = 0;
      this.exhausted = false;
      for (const message of messages) this.apply(message);
      this.idle();
    }, this.limits.settleMs);
  }
  receive(message: T, bytes: number) {
    if (!this.held) return false;
    if (this.exhausted) return true;
    if (
      this.queue.length >= this.limits.messages ||
      this.bytes + bytes > this.limits.bytes
    )
      this.exhaust();
    else {
      this.queue.push(message);
      this.bytes += bytes;
    }
    return true;
  }
  private exhaust() {
    if (this.exhausted) return;
    this.exhausted = true;
    this.discard();
    this.resync();
  }
  discard() {
    this.queue = [];
    this.bytes = 0;
  }
  destroy() {
    clearTimeout(this.settleTimer);
    clearTimeout(this.deadline);
    clearInterval(this.poll);
    this.owners.clear();
    this.blocking = false;
    this.discard();
  }
}
