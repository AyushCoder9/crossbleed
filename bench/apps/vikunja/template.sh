#!/bin/sh
# Makes one customer through Vikunja's own API, for Crossbleed to copy the shape of. Needs an empty database in DATABASE_URL.
set -e
cd "$(dirname "$0")"
export PORT=4803
../start.sh vikunja migrate >/dev/null 2>&1
../start.sh vikunja >/dev/null 2>&1 &
trap 'kill $! 2>/dev/null; docker ps -q --filter publish=4803 | xargs docker stop >/dev/null 2>&1 || true' EXIT
api=http://127.0.0.1:4803/api/v1
until curl -sf -m 2 "$api/info" >/dev/null; do sleep 0.5; done
send() { curl -s -X "$1" -H "content-type: application/json" -H "authorization: Bearer $token" -d "$3" "$api/$2" >/dev/null; }
send POST register '{"username":"template","email":"template@example.com","password":"template-pass-1"}'
token=$(curl -s -H "content-type: application/json" -d '{"username":"template","password":"template-pass-1"}' "$api/login" | sed 's/.*"token":"\([^"]*\)".*/\1/')
send PUT projects '{"title":"Move","description":"d"}'
send PUT projects/2/tasks '{"title":"Pack","description":"boxes"}'
send PUT projects/2/tasks '{"title":"Label","description":"tape"}'
send PUT labels '{"title":"home"}'
send PUT tasks/1/labels '{"label_id":1}'
send PUT tasks/1/comments '{"comment":"hello"}'
send PUT tasks/1/assignees '{"user_id":1}'
send PUT tasks/1/relations '{"other_task_id":2,"relation_kind":"related"}'
send PUT teams '{"name":"team"}'
send PUT projects/2/teams '{"team_id":1,"permission":0}'
send PUT projects/2/shares '{"permission":0}'
send PUT projects/2/webhooks '{"target_url":"https://example.com/x","events":["task.created"]}'
send PUT filters '{"title":"f","filters":{"filter":"done = false"}}'
