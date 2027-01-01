#!/bin/sh
# A visit route without the kit: the prompt of the break.rocks CLI, your AI, then the map.
# Usage: plan.sh "<request>" <south,west,north,east> [days]
# Set AI to the command that prints your AI's answer to a prompt given as its last argument (default: claude -p).
set -eu
request=$1
bounds=$2
days=${3:-1}
ai=${AI:-"claude -p"}

breakrocks experiences visit prompt --request "$request" --bounds "$bounds" --days "$days" --out prompt.md --force
# shellcheck disable=SC2086
$ai "$(cat prompt.md)" > draft.json
# A dry run: every stage searched on the map, the platform's check; nothing created. Exit 1 lists what to choose.
breakrocks experiences visit build draft.json
printf 'Create it, private? [y/N] '
read -r answer
case $answer in
  y|Y|yes|o|oui) breakrocks experiences visit build draft.json --yes ;;
  *) echo "Nothing created: draft.json is kept." ;;
esac
