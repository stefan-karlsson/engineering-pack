import type { Snapshot } from '../contracts/caseContracts.ts';

/** One text for the four digests of a case, whatever the order of the fields. */
function toSnapshotText(snapshot: Snapshot | undefined) {
  return [
    snapshot?.requirements,
    snapshot?.change,
    snapshot?.base,
    snapshot?.head,
  ].join();
}

export { toSnapshotText };
