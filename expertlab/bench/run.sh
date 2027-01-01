#!/usr/bin/env bash
# From repository root, trusted committed revision only. No host mounts.
set -euo pipefail
sha=$(git rev-parse HEAD)
work=$(mktemp -d)
name="expertlab-${work##*.}"
image="${name,,}:bench"
cleanup() {
  docker rm -fv "$name-run" "$name-db" >/dev/null 2>&1 || :
  docker image rm "$image" >/dev/null 2>&1 || :
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
mkdir "$work/deps" "$work/src" "$work/report"
git archive "$sha" | tar -x -C "$work/src"
cp "$work/src"/requirements{,-test}.txt "$work/deps/"
docker build -t "$image" -f "$work/src/expertlab/bench/Dockerfile" "$work/deps"
docker run --name "$name-db" --network none --memory 1g --cpus 1 -d mongo:7 --bind_ip 127.0.0.1 --wiredTigerCacheSizeGB 0.25
# Both processes share loopback only. No port publishing or Docker socket.
docker create --name "$name-run" --network "container:$name-db" --memory 3g --cpus 2 --pids-limit 512 \
  --cap-drop ALL --security-opt no-new-privileges "$image" sh -ec '
    # Rebuild the file index from the archive, never copy the host .git.
    test ! -e .git
    git init -q
    git add -f -- .
    exec python expertlab/bench/experiment.py "$@"
  ' bench "$@"
tar -C "$work/src" --owner=10001 --group=10001 -cf - . | docker cp -a - "$name-run:/work"
status=0
timeout 900 docker start -a "$name-run" >"$work/output" 2>&1 || status=$?
if ! docker cp "$name-run:/tmp/result.json" "$work/report/result.json"; then
  echo 'Experiment did not return a report' >&2
  exit 1
fi
python3 -I expertlab/bench/readout.py "$work/report/result.json" "$sha"
exit "$status"
