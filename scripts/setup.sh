#!/bin/sh
# Gets a fresh checkout ready to run: makes .env from .env.example and fills in the secrets, so nobody has to
# make them by hand. Safe to run again: a value that is already set is never changed.
#
#   sh scripts/setup.sh         make .env
#   sh scripts/setup.sh --db    also start the database with Docker (for `pnpm dev`)
set -eu

cd "$(dirname "$0")/.."

command -v openssl >/dev/null 2>&1 || { echo "openssl is needed to make the secrets. Install it and run this again." >&2; exit 1; }

new_env=false
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  new_env=true
  echo "Made .env from .env.example"
fi

# Sets NAME=value in .env, only where NAME is there with nothing after the = sign.
fill() {
  name=$1 value=$2
  grep -q "^$name=\$" .env || return 0
  tmp=$(mktemp)
  awk -v name="$name" -v value="$value" '$0 == name "=" { print name "=" value; next } { print }' .env >"$tmp"
  cat "$tmp" >.env
  rm -f "$tmp"
  echo "Made $name"
}

for name in BETTER_AUTH_SECRET ENCRYPTION_KEY SANDBOX_TOKEN; do
  fill "$name" "$(openssl rand -base64 32)"
done

# A database password of its own, only on a first run: an existing database keeps the password it was made with.
if $new_env && [ ! -d data/postgres ]; then
  password=$(openssl rand -hex 24)
  tmp=$(mktemp)
  awk -v password="$password" '
    $0 == "DB_PASSWORD=harbor" { print "DB_PASSWORD=" password; next }
    $0 == "DATABASE_URL=postgres://harbor:harbor@localhost:5432/harbor" {
      print "DATABASE_URL=postgres://harbor:" password "@localhost:5432/harbor"; next
    }
    { print }' .env >"$tmp"
  cat "$tmp" >.env
  rm -f "$tmp"
  echo "Made DB_PASSWORD"
fi

if [ "${1:-}" = "--db" ]; then
  docker compose up -d --wait db
  echo "The database is running."
fi

echo
echo "Ready. Keep a copy of .env somewhere safe: without ENCRYPTION_KEY, saved keys and tokens can't be read."
