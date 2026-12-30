#!/usr/bin/env bash
# The run's own backend and the Bughouse buddy for the Android end-to-end run (command #29).
#
#   bash scripts/android/backend.sh start | buddy | stop
#
# Needs: ./backend (the chess-app-backend checkout), a PostgreSQL on localhost:5432 with the role / database below (the workflow's service container, TEST-ONLY values the same as
# backend/docker-compose.yml), `npm ci` done in ./backend. Starts the server on port 3000 (the emulator reaches it at 10.0.2.2:3000) and the buddy: a second HUMAN socket that queues
# for a 1 minute Bughouse game and plays random legal moves, because a queue of one human waits for ever by design (the bots fill the empty seats only once two humans wait).
# No test-only server switch is set: the server runs with its normal limits. `stop` kills only the two processes this script started.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../../backend"
state="${ANDROID_E2E_STATE:-${RUNNER_TEMP:-/tmp}/android-e2e-state}"
mkdir -p "$state"
tsx="node node_modules/tsx/dist/cli.mjs"

stop_one() {
  local file="$1"
  if [ -f "$file" ]; then
    local pid
    pid="$(cat "$file")"
    pkill -P "$pid" 2>/dev/null || true
    kill "$pid" 2>/dev/null || true
    rm -f "$file"
  fi
}

case "${1:-}" in
  start)
    if curl -sf http://localhost:3000/health >/dev/null 2>&1; then
      echo "[backend] port 3000 already answers: refusing to start a second server" >&2
      exit 1
    fi
    export DATABASE_URL="${DATABASE_URL:-postgresql://chess:chess@localhost:5432/chess_app}"
    export JWT_SECRET="${JWT_SECRET:-$(openssl rand -hex 32)}"
    export PORT=3000
    # a throw-away database on this machine only
    case "$DATABASE_URL" in
      *@localhost:*|*@127.0.0.1:*) ;;
      *) echo "[backend] DATABASE_URL is not local: refusing" >&2; exit 1 ;;
    esac
    npx prisma generate >/dev/null
    npx prisma migrate deploy >/dev/null
    nohup $tsx src/index.ts > "$state/backend.log" 2>&1 &
    echo $! > "$state/backend.pid"
    for _ in $(seq 1 90); do
      if curl -sf http://localhost:3000/health >/dev/null 2>&1; then break; fi
      sleep 1
    done
    curl -sf http://localhost:3000/health >/dev/null || { echo "[backend] did not start; its log:" >&2; tail -n 40 "$state/backend.log" >&2; exit 1; }
    echo "[backend] up (pid $(cat "$state/backend.pid"))"
    # Two buddies queue now: two humans start a game of their own (with bots) after the fill wait, which gives the Spectate list something to show. The phone's own opponent is a THIRD
    # buddy, started on demand (`buddy`), so that the phone's queue is one human + one buddy.
    for n in 1 2; do
      BACKEND_URL=http://localhost:3000 TIME_CONTROL=5 nohup $tsx scripts/bughouse-buddy.mjs > "$state/buddy$n.log" 2>&1 &
      echo $! > "$state/buddy$n.pid"
    done
    sleep 3
    echo "[backend] two buddies started; the first lines of the first:"
    head -n 3 "$state/buddy1.log" || true
    ;;
  buddy)
    stop_one "$state/buddy3.pid" # a previous profile's phone opponent: one at a time
    BACKEND_URL=http://localhost:3000 TIME_CONTROL=60 nohup $tsx scripts/bughouse-buddy.mjs > "$state/buddy3.log" 2>&1 &
    echo $! > "$state/buddy3.pid"
    echo "[backend] a third buddy started (pid $(cat "$state/buddy3.pid"))"
    sleep 8
    echo "[backend] its first lines:"
    head -n 4 "$state/buddy3.log" || true
    ;;
  stop-buddy)
    # command #90b: the phone's opponent leaves (a scenario that could not end its match: with nobody connected the server voids it)
    stop_one "$state/buddy3.pid"
    echo "[backend] the phone's Bughouse opponent stopped"
    ;;
  friend)
    # W6: a logged-in FRIEND for the phone's room (command #32): joins the room whose 6-character code is the second argument, then plays as the phone's teammate.
    code="${2:?usage: backend.sh friend <room code>}"
    stop_one "$state/friend.pid"
    BACKEND_URL=http://localhost:3000 nohup $tsx scripts/bughouse-friend-buddy.mjs "$code" > "$state/friend.log" 2>&1 &
    echo $! > "$state/friend.pid"
    echo "[backend] a friend buddy started for the room (pid $(cat "$state/friend.pid"))"
    sleep 5
    echo "[backend] its first lines:"
    head -n 3 "$state/friend.log" || true
    ;;
  four-friend)
    # command #35: a logged-in FRIEND for the phone's 4-seat room (4 Player Chess / Giveaway / Chaturaji): joins the room whose 6-character code is the second argument and stays seated.
    code="${2:?usage: backend.sh four-friend <room code>}"
    stop_one "$state/four-friend.pid"
    BACKEND_URL=http://localhost:3000 nohup $tsx scripts/four-friend-buddy.mjs "$code" > "$state/four-friend.log" 2>&1 &
    echo $! > "$state/four-friend.pid"
    echo "[backend] a 4-seat friend buddy started for the room (pid $(cat "$state/four-friend.pid"))"
    sleep 5
    echo "[backend] its first lines:"
    head -n 3 "$state/four-friend.log" || true
    ;;
  three-friend)
    # commands #93, #97: a logged-in FRIEND for the phone's 3 or 6 Player Chess room, who plays (scripts/android/three-player-friend.mjs, in THIS repo) and resigns after the phone does.
    code="${2:?usage: backend.sh three-friend <room code>}"
    stop_one "$state/three-friend.pid"
    BACKEND_URL=http://localhost:3000 nohup node ../scripts/android/three-player-friend.mjs "$code" > "$state/three-friend.log" 2>&1 &
    echo $! > "$state/three-friend.pid"
    echo "[backend] a multi-seat friend started for the room (pid $(cat "$state/three-friend.pid"))"
    sleep 4
    echo "[backend] its first lines:"
    head -n 3 "$state/three-friend.log" || true
    ;;
  premove-opponent)
    # command #35b: the scripted 2-player opponent that joins the phone's Classic challenge and makes its premove illegal, twice (backend/scripts/premove-opponent.mjs).
    code="${2:?usage: backend.sh premove-opponent <challenge code>}"
    stop_one "$state/premove-opponent.pid"
    BACKEND_URL=http://localhost:3000 nohup $tsx scripts/premove-opponent.mjs "$code" > "$state/premove-opponent.log" 2>&1 &
    echo $! > "$state/premove-opponent.pid"
    echo "[backend] the premove opponent started for the challenge (pid $(cat "$state/premove-opponent.pid"))"
    sleep 4
    echo "[backend] its first lines:"
    head -n 3 "$state/premove-opponent.log" || true
    ;;
  capablanca-opponent)
    # command #83: the scripted Capablanca / CRC opponent of the phone's challenge AND a spectator socket. What each client was told (every move with its ply) is rewritten after every event
    # to $state/capablanca-opponent.json (printed path), which the driver compares with the phone's own list. Command #84c: the script lives in THIS repo (scripts/android) and holds its
    # reply while $state/capablanca-opponent.control says "pause" (the driver writes it around the rejoin).
    code="${2:?usage: backend.sh capablanca-opponent <challenge code>}"
    stop_one "$state/capablanca-opponent.pid"
    rm -f "$state/capablanca-opponent.json" "$state/capablanca-opponent.control"
    BACKEND_URL=http://localhost:3000 nohup node ../scripts/android/capablanca-opponent.mjs "$code" --state="$state/capablanca-opponent.json" --control="$state/capablanca-opponent.control" --delay=4000 > "$state/capablanca-opponent.log" 2>&1 &
    echo $! > "$state/capablanca-opponent.pid"
    echo "[backend] the Capablanca opponent + spectator started for the challenge (pid $(cat "$state/capablanca-opponent.pid")); state file $state/capablanca-opponent.json"
    sleep 3
    echo "[backend] its first lines:"
    head -n 3 "$state/capablanca-opponent.log" || true
    ;;
  stop)
    stop_one "$state/capablanca-opponent.pid"
    stop_one "$state/premove-opponent.pid"
    stop_one "$state/three-friend.pid"
    stop_one "$state/four-friend.pid"
    stop_one "$state/friend.pid"
    for n in 1 2 3; do stop_one "$state/buddy$n.pid"; done
    stop_one "$state/backend.pid"
    echo "[backend] stopped"
    ;;
  *)
    echo "usage: backend.sh start | buddy | stop" >&2
    exit 2
    ;;
esac
