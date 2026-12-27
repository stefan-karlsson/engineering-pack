import { parseDocument } from "yaml";
import { z } from "zod";
import { readOptional } from "./nativeFiles.ts";
import { pathsOverlap } from "./projectBoundary.ts";

const lockPath = "apm.lock.yaml";
const RelativePath = z
  .string()
  .refine(
    (path) =>
      !Array.from(path).some(
        (character) => character.charCodeAt(0) < 32 || character === "\\",
      ) &&
      path
        .split("/")
        .every((part) => part !== "" && part !== "." && part !== ".."),
  );
const Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/u);
const FileHashes = z.record(RelativePath, Digest);
const Owner = z.string().min(1);
const Deployment = z
  .object({
    kind: z.literal("project-relative"),
    scope: z.literal("project"),
    target: z.string().min(1),
    value: RelativePath,
    content_hash: Digest.nullable(),
    owners: z.array(Owner).min(1),
    active_owner: Owner,
  })
  .refine(
    ({ owners, active_owner }) =>
      new Set(owners).size === owners.length && owners.includes(active_owner),
  );
const Dependency = z.object({
  repo_url: Owner,
  source: Owner.optional(),
  local_path: Owner.optional(),
  deployed_files: z.array(RelativePath).default([]),
  deployed_file_hashes: FileHashes.default({}),
});
const DeploymentLock = z.object({
  lockfile_version: z.literal("4"),
  dependencies: z.array(Dependency),
  deployments: z.array(Deployment),
});
const EmptyLock = z.object({
  lockfile_version: z.literal("2"),
  dependencies: z.tuple([]),
  deployments: z.tuple([]),
});

export async function checkApmOwnership(
  project: string,
  managed: readonly string[],
) {
  const content = await readOptional(project, lockPath);
  if (content === undefined) {
    if ((await readOptional(project, "apm.yml")) !== undefined) {
      throw new Error(
        "APM ownership cannot be checked without apm.lock.yaml. Resolve the APM project before transfer.",
      );
    }
    return;
  }

  const paths = readClaims(content.toString("utf8"));
  const overlaps = paths.filter((path) =>
    managed.some((target) => pathsOverlap(path, target)),
  );
  if (overlaps.length > 0) {
    throw new Error(
      `APM already owns paths in ${lockPath}. Release them through APM before transfer:\n${overlaps.join("\n")}`,
    );
  }
}

function readClaims(text: string) {
  try {
    const document = parseDocument(text, { strict: true, uniqueKeys: true });
    if (document.errors.length > 0 || document.warnings.length > 0) {
      throw new Error("Invalid YAML.");
    }
    const value: unknown = document.toJS({ maxAliasCount: 0 });
    if (EmptyLock.safeParse(value).success) {
      return [];
    }

    return reconcileClaims(DeploymentLock.parse(value));
  } catch (cause) {
    throw new Error(
      "Cannot verify ownership in apm.lock.yaml. Resolve the unsupported or ambiguous APM lock before transfer.",
      { cause },
    );
  }
}

function reconcileClaims(lock: z.infer<typeof DeploymentLock>) {
  const dependencies = indexDependencies(lock.dependencies);
  const claims = new Set<string>();
  const hashes = new Map<string, string | null>();

  for (const deployment of lock.deployments) {
    const { target, value, owners, active_owner, content_hash } = deployment;
    const key = JSON.stringify([target, value]);
    if (
      claims.has(key) ||
      (hashes.has(value) && hashes.get(value) !== content_hash)
    ) {
      throw new Error("Deployments disagree about a target or path.");
    }
    claims.add(key);
    hashes.set(value, content_hash);

    for (const owner of owners) {
      const dependency = dependencies.get(owner);
      if (dependency === undefined || !dependency.paths.has(value)) {
        throw new Error("A deployment owner did not declare the path.");
      }
      const digest = dependency.hashes.get(value) ?? null;
      if (
        (owner === active_owner && digest !== content_hash) ||
        (content_hash === null && digest !== null)
      ) {
        throw new Error(
          "A deployment and dependency disagree about the content.",
        );
      }
      dependency.seen.add(value);
    }
  }

  for (const { paths, seen } of dependencies.values()) {
    if (paths.size !== seen.size) {
      throw new Error("A dependency declared a path without a deployment.");
    }
  }
  return [...hashes.keys()];
}

function indexDependencies(
  dependencies: readonly z.infer<typeof Dependency>[],
) {
  const indexed = new Map<
    string,
    {
      paths: Set<string>;
      hashes: Map<string, string>;
      seen: Set<string>;
    }
  >();
  for (const dependency of dependencies) {
    const {
      source,
      local_path,
      repo_url,
      deployed_files,
      deployed_file_hashes,
    } = dependency;
    const owner = source === "local" ? local_path : repo_url;
    if (
      owner === undefined ||
      indexed.has(owner) ||
      (source !== "local" && local_path !== undefined)
    ) {
      throw new Error("Dependency identity is missing or ambiguous.");
    }
    const paths = new Set(deployed_files);
    const hashes = new Map(Object.entries(deployed_file_hashes));
    if (
      paths.size !== deployed_files.length ||
      [...hashes.keys()].some((path) => !paths.has(path))
    ) {
      throw new Error("Dependency paths and hashes disagree.");
    }
    indexed.set(owner, { paths, hashes, seen: new Set<string>() });
  }
  return indexed;
}
