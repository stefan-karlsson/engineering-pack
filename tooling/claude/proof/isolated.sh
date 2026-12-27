#!/bin/bash
set -euo pipefail

project=$(cd "$(dirname "$0")/../../.." && pwd)
scenario=${1:?Pass a proof case or install, check, acceptance, build}
node_bin=$(dirname "$(readlink -f "${EP_NODE:?Pass a local Node executable}")")
pnpm=$(readlink -f "${EP_PNPM:?Pass the local pnpm executable}")
claude=$(readlink -f "${EP_CLAUDE:?Pass the local Claude Code executable}")
printf '%s  %s\n' \
  13a0a73b1ffac5dd027d6ae91715fe2d23f5c64d6a48ddf70b7012f9ece5dc62 "$claude" \
  523da3e7399044be5163aee6f57a77a6bef7454376e28f0a0627920bae1b76b6 /usr/bin/bwrap |
  sha256sum --quiet --check
[[ "$(uname -smr)" == 'Linux 7.0.0-48-generic x86_64' ]]

place=$(mktemp -d)
trap 'rm -r -- "$place"' EXIT
mkdir -p "$place"/{home,work,tmp,etc}
printf 'test:x:%s:%s:Test:/home/test:/bin/bash\n' "$(id -u)" "$(id -g)" > "$place/etc/passwd"
printf 'test:x:%s:\n' "$(id -g)" > "$place/etc/group"
printf '127.0.0.1 localhost\n' > "$place/etc/hosts"

mount=(--ro-bind "$project" /project)
fixture=()
command=(--chdir /work -- /usr/bin/timeout -k 3 55 node /project/tooling/claude/proof/run.ts "$scenario" "$(readlink /proc/self/ns/net)")
case "$scenario" in
  journey)
    codex=$(readlink -f "${EP_CODEX:?Pass the local Codex CLI executable}")
    printf '%s  %s\n' \
      3ad531ae35b6619a9a6545d8d337aefb6efe9a63c7595da813a2c1e837944c1f "$codex" |
      sha256sum --quiet --check
    mount+=(--ro-bind "$codex" /opt/cli/codex)
    command=(--chdir /work -- /usr/bin/timeout -k 3 180 node /project/tooling/stage-a/journey.ts "$(readlink /proc/self/ns/net)")
    ;;
  install)
    mount=(--bind "$project" /project --bind "${EP_STORE:?Pass a private copy of the local store}" /store
      --bind "${EP_CACHE:?Pass a private copy of the pnpm verification cache}" /cache)
    command=(--chdir /project -- pnpm install --offline --frozen-lockfile --ignore-scripts --store-dir /store --cache-dir /cache)
    ;;
  build)
    mount=(--bind "$project" /project)
    command=(--chdir /project -- pnpm build)
    ;;
  check)
    command=(--chdir /project -- pnpm check)
    ;;
  acceptance)
    fixture=(--setenv ALLOW_FIXTURE_COMMITS yes)
    command=(--chdir /project -- pnpm acceptance)
    ;;
  explicit|explicit-defective|clean|defective|direct|direct-session|combined|collision|changed-role|untrusted-input|stale|mismatched-result|report-binding|report-snapshot|report-observation|report-evidence|ambiguous|missing|missing-blob|binary|oversized)
    fixture=(--setenv ALLOW_FIXTURE_COMMITS yes)
    ;;
  summary|parent|session)
    ;;
  *)
    exit 2
    ;;
esac

/usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/bwrap --unshare-all --die-with-parent --new-session \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind "$node_bin/node" /opt/cli/node --ro-bind "$pnpm" /opt/pnpm/pnpm \
  --ro-bind "$(dirname "$pnpm")/dist" /opt/pnpm/dist --ro-bind "$claude" /opt/cli/claude \
  --ro-bind "$place/etc" /etc --proc /proc --dev /dev --dir /run \
  --bind "$place/home" /home/test --bind "$place/tmp" /tmp --bind "$place/work" /work \
  "${mount[@]}" \
  --setenv PATH /opt/cli:/opt/pnpm:/usr/bin:/bin:/usr/sbin --setenv HOME /home/test --setenv USER test --setenv SHELL /bin/bash \
  --setenv LANG C.UTF-8 --setenv TERM xterm-256color --setenv TMPDIR /tmp \
  --setenv CLAUDE_CONFIG_DIR /home/test/.claude --setenv XDG_CONFIG_HOME /home/test/.config \
  --setenv XDG_CACHE_HOME /home/test/.cache --setenv XDG_DATA_HOME /home/test/.local/share \
  --setenv XDG_STATE_HOME /home/test/.local/state --setenv CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC 1 \
  --setenv COREPACK_ENABLE_NETWORK 0 --setenv COREPACK_ENABLE_AUTO_INSTALL 0 \
  --setenv pnpm_config_verify_deps_before_run false --setenv npm_config_offline true \
  --setenv DISABLE_AUTOUPDATER 1 --setenv DISABLE_TELEMETRY 1 --setenv CLAUDE_CODE_DISABLE_AUTO_MEMORY 1 \
  --setenv CLAUDE_CODE_DISABLE_1M_CONTEXT 1 "${fixture[@]}" "${command[@]}"
