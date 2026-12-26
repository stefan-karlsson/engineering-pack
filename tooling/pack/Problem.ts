/** One thing a contributor must fix before the pack can be built. */
export interface Problem {
  readonly path: string;
  /** Says what is wrong and how to fix it. */
  readonly message: string;
}
