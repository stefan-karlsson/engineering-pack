#!/bin/bash
set -euo pipefail

stop() {
  printf '%s\n' \
    'Independent Codex review is unavailable. Requalify the isolated host and verify matched writable and restricted controls under its normal sandbox.' \
    "$1" >&2
  exit 3
}

[[ "$#" == 1 ]] || stop 'Pass exactly one mode: read-only, workspace-write or report.'
mode=$1
case "$mode" in
  read-only|workspace-write) record=delivery-summary.json ;;
  report) record=report-simulation.json ;;
  *) stop 'Unknown mode. Pass read-only, workspace-write or report.' ;;
esac
[[ -n "${EP_APPROVED:-}" ]] || stop 'Set EP_APPROVED to a verified, read-only export of the approved source.'
[[ -n "${EP_FIXTURE:-}" ]] || stop 'Set EP_FIXTURE to a fresh private fixture directory.'
[[ -n "${EP_NODE:-}" ]] || stop 'Set EP_NODE to a locally installed Node executable.'
[[ -n "${EP_CODEX:-}" ]] || stop 'Set EP_CODEX to the locally installed, pinned Codex executable.'

project=$(cd "$(dirname "$0")/../../.." && pwd) || stop 'Run the launcher from a built disposable source copy.'
approved=$(readlink -f "$EP_APPROVED") || stop 'Restore the verified source export.'
place=$(readlink -f "$EP_FIXTURE") || stop 'Create the private fixture directory.'
node=$(readlink -f "$EP_NODE") || stop 'Restore the local Node executable.'
codex=$(readlink -f "$EP_CODEX") || stop 'Restore the pinned Codex executable.'
[[ -d "$approved" && -r "$approved/skills/review-change/SKILL.md" ]] ||
  stop 'Restore the verified source export, including the portable review skill.'
[[ -x "$node" && -f "$node" ]] || stop 'Set EP_NODE to an existing local executable.'
[[ -x "$codex" && -f "$codex" ]] || stop 'Set EP_CODEX to the existing pinned executable.'
[[ -d "$place" && ! -L "$EP_FIXTURE" && "$(stat -c '%a:%u' "$place")" == "700:$(id -u)" ]] ||
  stop 'Create a fresh fixture directory owned by the current user with mode 700.'
for dir in home work tmp etc evidence; do
  [[ -d "$place/$dir" && ! -L "$place/$dir" ]] ||
    stop 'Provide real home, work, tmp, etc and evidence directories in the private fixture.'
done
for dir in home work tmp evidence; do
  [[ -z "$(ls -A "$place/$dir")" ]] ||
    stop 'Start with empty home, work, tmp and evidence directories in a fresh fixture.'
done
[[ "$(ls -A "$place/etc" | LC_ALL=C sort)" == $'group\nhosts\npasswd' ]] ||
  stop 'Provide only the fixture passwd, group and loopback hosts files in etc.'
for entry in passwd group hosts; do
  [[ -f "$place/etc/$entry" && ! -L "$place/etc/$entry" ]] ||
    stop 'Use regular files for the fixture passwd, group and hosts entries.'
done
cmp -s "$place/etc/passwd" <(printf 'test:x:%s:%s:Test:/home/test:/bin/bash\n' "$(id -u)" "$(id -g)") &&
  cmp -s "$place/etc/group" <(printf 'test:x:%s:\n' "$(id -g)") &&
  cmp -s "$place/etc/hosts" <(printf '127.0.0.1 localhost\n') ||
  stop 'Use the documented fixture UID, GID, home and loopback hosts entries.'

printf '%s  %s\n' \
  3ad531ae35b6619a9a6545d8d337aefb6efe9a63c7595da813a2c1e837944c1f "$codex" \
  523da3e7399044be5163aee6f57a77a6bef7454376e28f0a0627920bae1b76b6 /usr/bin/bwrap |
  sha256sum --quiet --check || stop 'Restore the pinned Codex and Bubblewrap binaries.'
[[ "$(uname -smr)" == 'Linux 7.0.0-48-generic x86_64' ]] ||
  stop 'Use the pinned Linux host or qualify the changed host separately.'
parent_network=$(readlink /proc/self/ns/net) || stop 'Restore access to the parent network namespace identity.'

status=0
/usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/bwrap --unshare-all --die-with-parent --new-session \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind "$node" /opt/bin/node --ro-bind "$codex" /opt/bin/codex \
  --ro-bind "$place/etc" /etc --proc /proc --dev /dev --dir /run \
  --ro-bind "$approved" /approved --ro-bind "$project" /project \
  --bind "$place/home" /home/test --bind "$place/tmp" /tmp --bind "$place/work" /work \
  --bind "$place/evidence" /evidence \
  --setenv PATH /opt/bin:/usr/bin:/bin --setenv HOME /home/test --setenv USER test --setenv SHELL /bin/bash \
  --setenv LANG C.UTF-8 --setenv TERM dumb --setenv TMPDIR /tmp --setenv CODEX_HOME /home/test/.codex \
  --setenv XDG_CONFIG_HOME /home/test/.config --setenv XDG_CACHE_HOME /home/test/.cache \
  --setenv XDG_DATA_HOME /home/test/.local/share --setenv XDG_STATE_HOME /home/test/.local/state \
  --setenv GIT_CONFIG_NOSYSTEM 1 --setenv ALLOW_FIXTURE_COMMITS yes --chdir /work -- \
  /usr/bin/timeout -k 3 55 node /project/tooling/codex/proof/run.ts "$mode" "$parent_network" ||
  status=$?
case "$status" in
  2) [[ -s "$place/evidence/$record" ]] ||
       stop 'The fixture exited without a verified case record. Inspect the retained diagnostics.'
     exit 2 ;;
  3) exit 3 ;;
  *) stop "The isolated fixture did not finish (exit $status). Inspect its diagnostics and repeat in a fresh qualified fixture." ;;
esac
