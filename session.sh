#!/bin/sh
# One sandboxed conversation with the agent:  ./session.sh [folder]
#
# The session works on a copy of the folder, inside its own container, and cannot change anything on
# this computer. Each time the agent finishes a turn, what it saved in outputs/ is copied back into
# the folder.
set -eu
# The whole path, because docker would take a bare name for one of its own volumes.
folder=$(cd "${1:-$(dirname "$0")/workspace}" && pwd)
cd "$(dirname "$0")"
name="pdf-editor-session-$$"

copy_outputs() {
  mkdir -p "$folder/outputs"
  docker cp "$name:/app/workspace/outputs/." "$folder/outputs/" > /dev/null 2>&1 || true
}

# The server writes the time into this file whenever a turn ends.
watch_turns() {
  last=""
  while sleep 2; do
    turn=$(docker exec "$name" cat /tmp/turn-ended 2> /dev/null) || continue
    [ "$turn" = "$last" ] || copy_outputs
    last=$turn
  done
}
watch_turns &
watcher=$!
# The container is removed here, not by --rm, so that the outputs can be copied out first.
trap 'kill "$watcher" 2> /dev/null; docker rm --force "$name" > /dev/null 2>&1' EXIT

# Without a terminal, such as with a message piped in, the chat reads its input as lines.
[ -t 0 ] && terminal="" || terminal="--no-TTY"
WORKSPACE=$folder docker compose run --name "$name" $terminal session || true

copy_outputs
echo "The session's outputs are in $folder/outputs"
