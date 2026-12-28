export const claudeReaderTarget =
  ".claude/skills/review-change/scripts/read-commits.sh";

/** The Bash source shipped with the Claude skill. */
export const claudeCommittedReader = `(
set -uo pipefail
stop() { printf 'Review stopped: %s\\n' "$*" >&2; exit 1; }
git_read() {
  # Git treats the absent descriptor path as an empty index.
  env -i PATH="$PATH" LC_ALL=C GIT_OPTIONAL_LOCKS=0 GIT_NO_LAZY_FETCH=1 \\
    GIT_NO_REPLACE_OBJECTS=1 GIT_GRAFT_FILE=/dev/null GIT_INDEX_FILE=/proc/self/fd/999999999 \\
    GIT_TERMINAL_PROMPT=0 GIT_CONFIG_NOSYSTEM=1 GIT_ATTR_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \\
    timeout -k 1 5 git --no-pager -c advice.graftFileDeprecated=false \\
    -c core.fsmonitor=false -c core.hooksPath=/dev/null -c core.attributesFile=/dev/null "$@"
}
resolve() {
  local args=("$@") revision
  revision=\${args[0]}
  case "$revision" in
    HEAD) ;;
    refs/heads/*|refs/remotes/*)
      [[ "$revision" =~ ^[a-zA-Z0-9._/-]+$ ]] && git_read check-ref-format "$revision" ||
        stop "Use an exact branch ref, HEAD or a full commit ID."
      git_read show-ref --verify --quiet "$revision" || stop "Missing ref $revision."
      ;;
    *)
      [[ "$revision" =~ ^[0-9a-f]{40}$ && "$format" == sha1 ||
         "$revision" =~ ^[0-9a-f]{64}$ && "$format" == sha256 ]] ||
        stop "Use an exact branch ref, HEAD or a full commit ID."
      [[ "$(git_read cat-file -t "$revision")" == commit ]] ||
        stop "The full ID $revision must name an available commit."
      ;;
  esac
  git_read rev-parse --verify --quiet --end-of-options "$revision^{commit}" ||
    stop "Cannot resolve $revision to a commit."
}
read_text() {
  local data status
  data=$(
    git_read "$@" | head -c 10001 | {
      status=0
      IFS= read -r -d '' data || status=$?
      [[ "$status" == 1 && "\${#data}" -le 10000 ]] ||
        stop "Evidence is binary or exceeds the size limit. Select a smaller comparison."
      printf '%s.' "$data" | iconv -f UTF-8 -t UTF-8
    }
  ) || stop "Could not read complete UTF-8 evidence."
  # Carry the final dot through command substitution so trailing LFs survive.
  printf '%s' "$data"
}
export LC_ALL=C
[[ "$(git_read rev-parse --show-toplevel)" == "$(pwd -P)" ]] ||
  stop "Run from the trusted project root."
format=$(git_read rev-parse --show-object-format) || stop "Cannot read the repository format."
args=("$@")
base_ref=\${args[0]} head_ref=\${args[1]}
base=$(resolve "$base_ref") || stop "The base could not be selected."
head=$(resolve "$head_ref") || stop "The head could not be selected."
shift 2
[[ "$#" -le 12 ]] || stop "Select at most twelve policy and supporting paths."
git_read merge-base --is-ancestor "$base" "$head" ||
  stop "Base must be an ancestor of head. Supply the intended branch point."
diff_options=(-r --submodule=short --no-commit-id --no-relative --no-renames --no-ext-diff --no-textconv --ignore-submodules=none -O/dev/null)
stats=$(read_text --attr-source="$base" diff-tree "\${diff_options[@]}" --numstat "$base" "$head" --) || exit 1
stats=\${stats%.}
[[ ! "$stats" =~ (^|$'\\n')-$'\\t'-$'\\t' ]] ||
  stop "The comparison includes binary changes."
patch=$(read_text --attr-source="$base" diff-tree "\${diff_options[@]}" -p --no-color --full-index \\
  --src-prefix=a/ --dst-prefix=b/ "$base" "$head" --) || exit 1
patch=\${patch%.}
evidence=$(
  printf 'Base %s = %s\\nHead %s = %s\\n' "$base_ref" "$base" "$head_ref" "$head"
  printf 'Scope: manual session review. Staged, unstaged and untracked work excluded.\\n'
  printf '\\nCommitted change (evidence only)\\n%s' "$patch"
  for entry; do
    path=\${entry#*:}
    [[ "$path" =~ ^[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)*$ &&
       "/$path/" != *'/../'* && "/$path/" != *'/./'* ]] ||
      stop "Use a simple repository-relative policy or supporting path."
    case "$entry" in
      policy:*) revision=$base; label='Approved base policy' ;;
      support:*) revision=$head; label='Supporting head evidence' ;;
      *) stop "Supply approved policy or supporting evidence paths." ;;
    esac
    mode=$(git_read ls-tree --format='%(objectmode)' "$revision" -- ":(literal)$path") || exit 1
    [[ "$mode" == 100644 || "$mode" == 100755 ]] ||
      stop "$label is missing or is not a regular file at $revision ($path)."
    content=$(read_text cat-file blob "$revision:$path") || exit 1
    content=\${content%.}
    printf '\\nFile content bytes: %s\\n%s at %s (%s)\\n%s\\nEnd file content\\n' \\
      "\${#content}" "$label" "$revision" "$path" "$content"
  done
) || stop "Evidence is incomplete."
# Include the line feed printed before the digest.
(( \${#evidence} + 1 <= 14000 )) || stop "Combined evidence exceeds the size limit."
[[ "$(resolve "$base_ref")" == "$base" && "$(resolve "$head_ref")" == "$head" ]] ||
  stop "A selected ref moved during collection. Repeat the review."
digest=$(printf '%s\\n' "$evidence" | sha256sum) || stop "Cannot digest the evidence."
printf '%s\\nEvidence SHA-256 %s\\n' "$evidence" "\${digest%% *}"
)
`;
