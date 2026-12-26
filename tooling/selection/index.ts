export type { CommitId } from "./CommitId.ts";
export {
  type CheckFreshnessInput,
  checkFreshness,
  type Freshness,
  type StaleReason,
} from "./checkFreshness.ts";
export { describeFreshness, describeOutcome } from "./describeOutcome.ts";
export {
  type CreateGitRepositoryOptions,
  createGitRepository,
} from "./git/createGitRepository.ts";
export type {
  ChangedFile,
  CommitPair,
  CommittedEntry,
  LocalWork,
  MovingRevision,
  PinnedRevision,
  Repository,
  ResolvedRevision,
  StoredFile,
  SubmodulePointer,
  TargetBranch,
  Upstream,
} from "./Repository.ts";
export type { Revision } from "./Revision.ts";
export type {
  BaseRelation,
  BaseSource,
  BranchRequest,
  ChangeRequest,
  Clarification,
  ExcludedLocalWork,
  RangeRequest,
  SelectedChange,
  SelectedRevision,
  SelectionOutcome,
} from "./SelectionOutcome.ts";
export { type SelectChangeInput, selectChange } from "./selectChange.ts";
