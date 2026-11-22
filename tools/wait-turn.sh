#!/usr/bin/env bash
# Waits (long-polling MCP wait_for_events) until something the AI must react to happens: a turn
# change, a gambit, speech or a dialogue answer; prints those lines. For the AI side in tests.
#   tools/wait-turn.sh <config.json> [max polls]
cfg="$1"; max="${2:-40}"
since=$(node tools/ai.ts --config "$cfg" look_at_table | grep -oE "since \(for wait_for_events\): [0-9:]+" | grep -oE "[0-9]+:[0-9]+$")
for _ in $(seq 1 "$max"); do
  out=$(node tools/ai.ts --config "$cfg" wait_for_events since="\"$since\"" timeout_s=25 2>&1)
  new=$(echo "$out" | grep -oE "^since: [0-9:]+" | head -1 | cut -d' ' -f2)
  [ -n "$new" ] && since=$new
  lines=$(echo "$out" | grep -vE "^since|^---|nothing happened|^$")
  [ -n "$lines" ] && echo "$lines"
  if echo "$lines" | grep -qE 'Turn: |gambit|tries something|: "|dialogue|answers'; then exit 0; fi
done
