/** A problem with a connector the owner can fix, in their words. Anything else is logged and shown as a retry. */
export class ConnectorProblem extends Error {
  constructor(
    message: string,
    /** The outside service's HTTP status, when it answered. */
    readonly status?: number,
  ) {
    super(message)
  }
}
