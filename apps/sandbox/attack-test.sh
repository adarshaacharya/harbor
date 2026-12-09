#!/bin/sh
# Builds the sandbox image, starts it locked down exactly as docker-compose.yml does, attacks it from a second
# container on its private network, and cleans up. Exits non-zero if any attack gets through.
set -e
cd "$(dirname "$0")/../.."
TOKEN=$(openssl rand -hex 24)
NET=harbor-sbx-attack-net
cleanup() { docker rm -f harbor-sbx-attack >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
docker build -q -f docker/sandbox.Dockerfile -t harbor-sandbox:attack-test . >/dev/null
docker network create --internal "$NET" >/dev/null
docker run -d --name harbor-sbx-attack --network "$NET" -e SANDBOX_TOKEN="$TOKEN" \
  --read-only --tmpfs /work:size=2g,mode=0711 --tmpfs /tmp:size=256m \
  --cap-drop ALL --cap-add SETUID --cap-add SETGID --cap-add CHOWN --cap-add KILL --cap-add DAC_OVERRIDE --cap-add FOWNER \
  --security-opt no-new-privileges:true --pids-limit 256 --memory 2g --cpus 2 harbor-sandbox:attack-test >/dev/null
sleep 3
docker run --rm --network "$NET" -e T="$TOKEN" -v "$PWD/apps/sandbox/attack_test.py:/attack_test.py:ro" \
  harbor-sandbox:attack-test python /attack_test.py
