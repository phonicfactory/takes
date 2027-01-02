#!/usr/bin/env bash
# Is Takes up, and is it this build? The home page is the one in dist/, and the
# Worker answers with its identity and sign-in details, which need its secrets.
#
#   check-live.sh <address>
#
# TRIES and WAIT (seconds between tries) can be set in the environment. The
# default is about three minutes: a new address needs time for its certificate.
set -uo pipefail
url="$1" tries="${TRIES:-18}" wait="${WAIT:-10}"
script="$(grep -o '/assets/index-[^"]*\.js' dist/index.html | head -n 1)"
[ -n "$script" ] || { echo "No build in dist/ to compare with."; exit 1; }

get() { curl -sS --fail --max-time 10 "$url$1" 2>&1; }

for ((i = 1; i <= tries; i++)); do
  if ! grep -qF "$script" <<<"$(get /)"; then why="the home page isn't this build"
  elif ! grep -qF '"id":"did:web:takes.phonicfactory.com"' <<<"$(get /.well-known/did.json)"; then why="the Worker didn't give its identity"
  elif [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$url/assets/missing.js")" != 404 ]; then why="a missing file isn't a 404"
  elif [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X POST "$url/hooks/antiphony")" != 401 ]; then why="unsigned news isn't refused"
  elif ! grep -qF '"client_id"' <<<"$(get /auth/client-metadata.json)"; then why="sign-in isn't set up"
  else
    echo "$url is up, on this build."
    exit 0
  fi
  echo "Try $i of $tries: $why."
  [ "$i" -lt "$tries" ] && sleep "$wait"
done
echo "::error::The site isn't right after this deploy. To go back: npx wrangler rollback"
exit 1
