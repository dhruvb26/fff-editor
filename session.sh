#!/bin/sh
# One sandboxed conversation with the agent:  ./session.sh [folder]
#
# The session works on a copy of the folder, inside its own container, and cannot change anything on
# this computer. When the chat ends, what it saved in outputs/ is copied back into the folder.
set -eu
# The whole path, because docker would take a bare name for one of its own volumes.
folder=$(cd "${1:-$(dirname "$0")/workspace}" && pwd)
cd "$(dirname "$0")"
name="pdf-editor-session-$$"
# The container is removed here, not by --rm, so that the outputs can be copied out first.
trap 'docker rm --force "$name" > /dev/null 2>&1' EXIT

# Without a terminal, such as with a message piped in, the chat reads its input as lines.
[ -t 0 ] && terminal="" || terminal="--no-TTY"
WORKSPACE=$folder docker compose run --name "$name" $terminal session || true

mkdir -p "$folder/outputs"
if docker cp "$name:/app/workspace/outputs/." "$folder/outputs/" 2> /dev/null; then
  echo "Copied the session's outputs to $folder/outputs"
else
  echo "The session saved no outputs"
fi
