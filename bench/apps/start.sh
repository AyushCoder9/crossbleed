#!/bin/sh
# Runs a published Docker image against the database Crossbleed hands over. usage: start.sh miniflux|vikunja [migrate]
set -e
url=$(printf %s "$DATABASE_URL" | sed 's/127\.0\.0\.1\|localhost/host.docker.internal/' | sed 's/127.0.0.1/host.docker.internal/')
name="crossbleed-$1-$$"
add="--add-host host.docker.internal:host-gateway"
trap 'docker rm -f "$name" >/dev/null 2>&1' EXIT INT TERM
case "$1" in
  miniflux)
    case "$url" in *\?*) ;; *) url="$url?sslmode=disable" ;; esac
    docker run --rm $add --name "$name" -p "${PORT:-4801}:8080" -e DATABASE_URL="$url" -e LISTEN_ADDR=0.0.0.0:8080 -e DISABLE_SCHEDULER_SERVICE=1 miniflux/miniflux:${MINIFLUX_VERSION:-latest} /usr/bin/miniflux ${2:+-migrate} & ;;
  vikunja)
    rest=${url#*://}; login=${rest%%@*}; host=${rest#*@}; db=${host#*/}
    docker run --rm $add --name "$name" --tmpfs /tmp:mode=1777 -p "${PORT:-4802}:3456" -e VIKUNJA_DATABASE_TYPE=postgres -e VIKUNJA_DATABASE_HOST="${host%%/*}" -e VIKUNJA_DATABASE_USER="${login%%:*}" \
      -e VIKUNJA_DATABASE_PASSWORD="${login#*:}" -e VIKUNJA_DATABASE_DATABASE="${db%%\?*}" -e VIKUNJA_SERVICE_SECRET=practice -e VIKUNJA_SERVICE_PUBLICURL="http://localhost:${PORT:-4802}" \
      -e VIKUNJA_FILES_BASEPATH=/tmp/files -e VIKUNJA_RATELIMIT_ENABLED=false vikunja/vikunja:${VIKUNJA_VERSION:-latest} ${2:+migrate} & ;;
esac
wait $!
