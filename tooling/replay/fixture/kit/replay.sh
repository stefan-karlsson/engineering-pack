#!/bin/sh
set -eu
umask 077
PATH=/usr/bin:/bin
export PATH
unset CDPATH
cd -P -- "$(/usr/bin/dirname -- "$0")"
exec /usr/bin/env -i PATH=/usr/bin:/bin LANG=C.UTF-8 /usr/bin/python3 -I -B private/launch.py "$@"
