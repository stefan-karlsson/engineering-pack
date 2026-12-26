declare const commitIdBrand: unique symbol;

/** The full object name of one commit. It can never point to another commit. */
export type CommitId = string & { readonly [commitIdBrand]: true };

const fullObjectName = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export function parseCommitId(text: string): CommitId | undefined {
  return isCommitId(text) ? text : undefined;
}

function isCommitId(text: string): text is CommitId {
  return fullObjectName.test(text);
}
