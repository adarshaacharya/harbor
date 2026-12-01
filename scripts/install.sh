#!/bin/sh
# Installs the app on a server or a computer that has Docker, in one command:
#
#   curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh
#
# It downloads the ready-built images of the newest code (nothing is built here), makes the settings file with its secrets, starts
# everything and prints the address to open. Safe to run again. Read it before you run it.
#
#   --url <address>   the address people will open: a domain (shop.example.com) turns on HTTPS by itself;
#                     http://… is used as it is. Without it, the installer asks.
#   --email <email>   your email: only it can create the owner account. Without it, the installer asks.
#   --version <id>    run an earlier version instead of the newest: a commit id from GitHub, e.g. 2c143bb
#   --dir <folder>    where to install (default ~/omnichannel)
#   --no-start        get everything ready but don't start it
#   --upgrade         back up, then move this install to the newest version (or --version)
#   --backup          save the database, the files and .env into backups/
#   --restore         put the newest backup back (or --from <date> for another, e.g. 2026-12-01-151540).
#                     Replaces everything in the install; --yes skips the question.
#   --doctor          check what is and isn't working, and what to do about it
set -eu

REPO=adarshaacharya/omnichannel
DIR=${INSTALL_DIR:-$HOME/omnichannel}
VERSION= URL= EMAIL= FROM= MODE=install START=true SURE=false

while [ $# -gt 0 ]; do
  case $1 in
    --url) URL=$2; shift 2 ;;
    --email) EMAIL=$2; shift 2 ;;
    --version) VERSION=$2; shift 2 ;;
    --dir) DIR=$2; shift 2 ;;
    --no-start) START=false; shift ;;
    --upgrade) MODE=upgrade; shift ;;
    --backup) MODE=backup; shift ;;
    --restore) MODE=restore; shift ;;
    --from) FROM=$2; shift 2 ;;
    --yes) SURE=true; shift ;;
    --doctor) MODE=doctor; shift ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

say() { printf '%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }

# ── What this needs ─────────────────────────────────────────────────────────
command -v curl >/dev/null 2>&1 || stop "curl is needed. Install it and run this again."
command -v openssl >/dev/null 2>&1 || stop "openssl is needed. Install it and run this again."
command -v docker >/dev/null 2>&1 || stop "Docker is needed. Install it from https://docs.docker.com/get-docker/ and run this again."
docker compose version >/dev/null 2>&1 || stop "Docker Compose v2 is needed. Update Docker (https://docs.docker.com/compose/install/) and run this again."
docker info >/dev/null 2>&1 || stop "Docker isn't running, or this user can't use it. Start Docker (or run this with sudo) and try again."

# Sets NAME=value in .env, replacing the line if it is there (even commented out), adding it otherwise.
set_env() {
  name=$1 value=$2 tmp=$(mktemp)
  awk -v name="$name" -v value="$value" '
    !done && ($0 ~ "^#? ?" name "=") { print name "=" value; done = 1; next }
    { print }
    END { if (!done) print name "=" value }' .env >"$tmp"
  cat "$tmp" >.env
  rm -f "$tmp"
}

get_env() { sed -n "s/^$1=//p" .env | head -1; }

backup() {
  mkdir -p backups
  chmod 700 backups
  stamp=$(date +%Y-%m-%d-%H%M%S)
  if [ -n "$(docker compose ps -q db 2>/dev/null)" ]; then
    docker compose exec -T db pg_dump -U omni omni | gzip >"backups/database-$stamp.sql.gz"
    say "Saved the database to backups/database-$stamp.sql.gz"
  else
    say "The database isn't running, so it wasn't saved."
  fi
  # .env holds the key that unlocks saved keys and tokens, so it goes with the files.
  [ -d data/uploads ] && files="data/uploads .env" || files=".env"
  tar -czf "backups/files-$stamp.tar.gz" $files
  chmod 600 backups/*
  say "Saved the files and .env to backups/files-$stamp.tar.gz"
  say "Copy the backups folder to another computer: a backup on the same server is lost with it."
}

# Puts a backup back: the database as it was, and the uploaded files. The install must have started once, so the
# database has the app's roles. .env is left alone: it is in the backup, for moving to a new server by hand.
restore() {
  stamp=$FROM
  [ -n "$stamp" ] || stamp=$(ls backups/database-*.sql.gz 2>/dev/null | sed 's/.*database-\(.*\)\.sql\.gz/\1/' | sort | tail -1)
  [ -n "$stamp" ] || stop "No backup found in $DIR/backups."
  [ -f "backups/database-$stamp.sql.gz" ] || stop "No backup from $stamp in $DIR/backups."
  if ! $SURE; then
    [ -r /dev/tty ] || stop "This replaces everything in the install. Run it again with --yes to go ahead."
    say "This replaces everything in the install with the backup from $stamp."
    say "Anything added since then is lost. Type yes to go ahead."
    printf '> '
    read -r answer </dev/tty || answer=
    [ "$answer" = yes ] || stop "Nothing was changed."
  fi
  docker compose up -d --wait --no-build db
  docker compose stop app worker
  docker compose exec -T db psql -q -U omni -d postgres -v ON_ERROR_STOP=1 \
    -c 'drop database if exists omni with (force)' -c 'create database omni owner omni'
  gunzip -c "backups/database-$stamp.sql.gz" | docker compose exec -T db psql -q -U omni -d omni -v ON_ERROR_STOP=1 >/dev/null
  say "Put the database back."
  if [ -f "backups/files-$stamp.tar.gz" ] && tar -tzf "backups/files-$stamp.tar.gz" | grep -q '^data/uploads'; then
    rm -rf data/uploads
    tar -xzf "backups/files-$stamp.tar.gz" data/uploads
    say "Put the files back."
  fi
  docker compose up -d --wait --no-build
  say
  say "Restored the backup from $stamp."
}

# There are no numbered releases: the main branch is the release, and every commit there is built into images
# tagged latest and sha-<its first seven characters>. --version picks one of those commits.
if [ -n "$VERSION" ]; then
  REF=$VERSION
  TAG=sha-$(printf '%s' "$VERSION" | cut -c1-7)
else
  REF=main
  TAG=latest
fi
VERSION=${VERSION:-the newest version}

# The files a version runs from: its Compose file, the settings template and the script that makes the secrets.
fetch() {
  source=${INSTALL_SOURCE:-https://raw.githubusercontent.com/$REPO/$REF}
  mkdir -p scripts
  for file in docker-compose.yml .env.example scripts/setup.sh; do
    curl -fsSL "$source/$file" -o "$file.new" || stop "Couldn't download $file for $VERSION. Check the commit id and your connection."
    mv "$file.new" "$file"
  done
}

start() {
  say "Downloading $VERSION…"
  docker compose pull --quiet
  say "Starting…"
  docker compose up -d --wait --no-build
}

# ── Backup and upgrade work on an install that is already there ─────────────
if [ "$MODE" != install ]; then
  [ -f "$DIR/.env" ] || stop "No install found in $DIR. Use --dir to say where it is."
  cd "$DIR"
  if [ "$MODE" = backup ]; then backup; exit 0; fi
  if [ "$MODE" = restore ]; then restore; exit 0; fi
  if [ "$MODE" = doctor ]; then exec docker compose exec -T app node apps/server/dist/doctor.js; fi

  backup
  fetch
  set_env APP_VERSION "$TAG"
  start
  say
  say "Now on $VERSION."
  exit 0
fi

# ── Install ─────────────────────────────────────────────────────────────────
mkdir -p "$DIR"
cd "$DIR"
first=true
[ -f .env ] && first=false

fetch
sh scripts/setup.sh >/dev/null
set_env APP_VERSION "$TAG"

# The address is asked once, on the first install; later runs keep what .env says.
if $first && [ -z "$URL" ] && [ -r /dev/tty ]; then
  say
  say "What address will people open?"
  say "  A domain you own, like shop.example.com (it must already point to this server), or"
  say "  leave empty to try it on this computer."
  printf '> '
  read -r URL </dev/tty || URL=
fi

# Who may create the owner account, so a stranger who finds the address first can't take the install.
if $first && [ -z "$EMAIL" ] && [ -r /dev/tty ]; then
  say
  say "Your email? Only this email can create the owner account."
  printf '> '
  read -r EMAIL </dev/tty || EMAIL=
fi
[ -z "$EMAIL" ] || set_env OWNER_EMAIL "$EMAIL"

if [ -n "$URL" ]; then
  case $URL in
    http://*)
      set_env PUBLIC_URL "${URL%/}"
      ;;
    *)
      domain=${URL#https://}
      domain=${domain%%/*}
      # Caddy gets the certificate and answers on 80 and 443; the app itself is then closed to the outside.
      set_env PUBLIC_URL "https://$domain"
      set_env DOMAIN "$domain"
      set_env COMPOSE_PROFILES https
      set_env APP_BIND 127.0.0.1
      set_env TRUST_PROXY true
      if command -v getent >/dev/null 2>&1 && ! getent hosts "$domain" >/dev/null 2>&1; then
        say
        say "Note: $domain doesn't point anywhere yet. Point it to this server's IP address; HTTPS starts"
        say "working by itself a few minutes after that."
      fi
      ;;
  esac
fi

if ! $START; then
  say
  say "Ready in $DIR. Start it with: cd $DIR && docker compose up -d --no-build"
  exit 0
fi

start

say
if [ -n "$(get_env OWNER_EMAIL)" ]; then
  say "It's running. Open $(get_env PUBLIC_URL) and create your account with $(get_env OWNER_EMAIL)."
else
  # No owner email, so the app asks for its setup code: the same one it works out from its secret.
  code=$(printf 'owner-setup' | openssl dgst -sha256 -hmac "$(get_env BETTER_AUTH_SECRET)" -hex | sed 's/^.* //' | cut -c1-32)
  say "It's running. Create your account with your setup link (keep it to yourself):"
  say "  $(get_env PUBLIC_URL)/onboarding?setup=$code"
fi
say
say "Keep a copy of $DIR/.env somewhere safe. Without it, saved keys and tokens can't be read."
say "Upgrade later:  curl -fsSL https://raw.githubusercontent.com/$REPO/main/scripts/install.sh | sh -s -- --upgrade"
