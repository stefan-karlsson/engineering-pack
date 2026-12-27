/** The adapter gives no answer. The dispute stays open and earns no credit. */
interface Withheld {
  readonly kind: "withheld";
  readonly reason:
    | "other-identity"
    | "unsupported"
    | "ambiguous"
    | "insufficient-evidence";
  readonly detail: string;
}

function withhold(reason: Withheld["reason"], detail: string): Withheld {
  return { kind: "withheld", reason, detail };
}

export type { Withheld };
export { withhold };
