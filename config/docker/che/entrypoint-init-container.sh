#!/bin/bash
set -e

cp /usr/local/bin/orca-entrypoint.sh /orca/entrypoint.sh
cp /usr/local/bin/orca-pairing-page.js /orca/pairing-page.js
cp /usr/local/bin/shared-runtime.sh /orca/runtime.sh
cp /usr/local/bin/shared-bashrc.sh /orca/bashrc.sh
cp /usr/local/bin/orca-rc-relay.cjs /orca/rc-relay.cjs
# The volume can survive a restart. Replace each directory whole, so neither stale
# files from an older Orca nor a nested copy stay behind. runtime and cli are the
# layout of images before the server tarball.
rm -rf /orca/runtime /orca/cli
for directory in server web bin skills; do
  rm -rf "/orca/$directory"
  cp -r "/opt/orca/$directory" "/orca/$directory"
done
cp /opt/orca/LICENSE /orca/LICENSE

echo "Orca injector complete"
