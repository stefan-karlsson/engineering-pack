import type { TargetBranch, Upstream } from "../Repository.ts";
import { type GitQuestions, toFields, toLines } from "./GitQuestions.ts";

const branchPrefix = "refs/heads/";
const remoteHeadSuffix = "HEAD";

export async function listDefaultBranches(
  git: GitQuestions,
): Promise<readonly TargetBranch[]> {
  const lines = toLines(
    await git.ask(
      "for-each-ref",
      "--format=%(refname) %(symref)",
      `refs/remotes/**/${remoteHeadSuffix}`,
    ),
  );

  return lines.flatMap((line) => {
    const [remoteHead = "", ref = ""] = line.split(" ");
    const remotePrefix = remoteHead.slice(0, -remoteHeadSuffix.length);

    return ref.startsWith(remotePrefix)
      ? [{ ref, branchName: ref.slice(remotePrefix.length) }]
      : [];
  });
}

/**
 * Counts every `branch.<name>.merge` setting, because Git's own `%(upstream)`
 * shows only the first. Git applies the fetch settings to a single one. With
 * several, or without a result, the settings themselves are the answer.
 */
export async function findUpstream(
  git: GitQuestions,
  branch: string,
): Promise<Upstream> {
  if (!branch.startsWith(branchPrefix)) {
    return { kind: "none" };
  }

  const setting = `branch.${branch.slice(branchPrefix.length)}.merge`;
  const settings = toFields(
    await git.find("config", "-z", "--get-all", setting),
  );
  const [merge, ...others] = settings;
  if (merge === undefined) {
    return { kind: "none" };
  }

  const ref = others.length === 0 ? await findTrackedRef(git, branch) : "";

  return ref === ""
    ? { kind: "unclear", settings }
    : {
        kind: "single",
        branch: {
          ref,
          branchName: merge.startsWith(branchPrefix)
            ? merge.slice(branchPrefix.length)
            : merge,
        },
      };
}

async function findTrackedRef(
  git: GitQuestions,
  branch: string,
): Promise<string> {
  const lines = toLines(
    await git.ask("for-each-ref", "--format=%(refname) %(upstream)", branch),
  );
  const [, ref = ""] =
    lines.map((line) => line.split(" ")).find(([name]) => name === branch) ??
    [];

  return ref;
}
