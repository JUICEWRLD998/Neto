/** A refusal that has its own HTTP status and a stable code the client can branch on. */
export class CoordinatorError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}
