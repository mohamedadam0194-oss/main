/** A business rule was broken. `code` is stable and is translated in the interface. */
export class DomainError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 422) {
    super(message);
    this.name = "DomainError";
  }
}
