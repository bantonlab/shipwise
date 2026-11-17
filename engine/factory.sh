#!/usr/bin/env bash
# factory.sh: the sgb-orchestrator engine. Runs one task through its workflow.
# Normally started by `sgb run <N>`.
#
#   SGB_HOME=<package dir> engine/factory.sh sgb-orchestrator/tasks/<user>/runs/task-<N> [--no-wait] [--set key=value]...
#
# The task is the "## Task <N>" section of the user's tasks.md (or of an archive/<n>-archive.md
# file, once it has moved there). The argument is its run folder, where state, logs and
# feedback go. The workflow is sgb-orchestrator/workflows/<name>.json, where <name> comes from a
# `Workflow: <name>` line in the task (default "default"; without a repo file, the package's
# templates/workflows/default.json). See engine/workflow.js for the format.
#
# The script owns every decision: it runs a step, reads its outcome, and follows the arrow for
# that outcome. Each Skill step is one `claude -p` process with the step's skills: "builder"
# steps resume one shared session, "fresh" steps start clean. A Command step runs bash; it can
# write key=value lines to $SGB_OUTPUT to set its outcome, decisions and named outputs. A
# Parallel step runs several steps at once; a Workflow step runs another workflow inside this
# run. Each step's feedback (a review's findings, a failing test's output, a person's note)
# goes to the next step, and every step's output stays available as {out.<step>}.
# Steps can decide the workflow's named decisions, and a step with `when: <decision>` is skipped
# unless that decision was made. --set gives the run inputs ({input.<key>}); an input named
# after a decision, set to true, makes that decision up front.
#
# At a gate, or when an outcome has no arrow, the run waits for a person (sgb approve /
# sgb changes / sgb choose, or the dashboard, which write raw/decision.json) and then carries
# on. With --no-wait it exits 10 instead, and the next `sgb run` resumes there. At the End
# step of the top workflow the run folder is deleted (unless the step says keep): what's left
# is what the run wrote under the task.
#
# Exit codes: 0 done, 10 waiting on a person (--no-wait), 1 error.
# Requires: bash 4+, git, jq, claude.
set -euo pipefail
shopt -s nullglob

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SPEC=${1:?usage: factory.sh sgb-orchestrator/tasks/<user>/runs/task-<N> [--no-wait] [--workflow NAME] [--set key=value]...}
SPEC=${SPEC%/}   # the run folder
shift
NO_WAIT=""
SETS=()
WF_ARG=""   # --workflow: overrides the task's Workflow: line when the run starts
while (( $# )); do
  case $1 in
    --no-wait) NO_WAIT=1 ;;
    --workflow) WF_ARG=${2:?--workflow needs a name}; shift ;;
    --workflow=*) WF_ARG=${1#--workflow=} ;;
    --set) SETS+=("${2:?--set needs key=value}"); shift ;;
    --set=*) SETS+=("${1#--set=}") ;;
    *) echo "factory.sh: unknown argument $1" >&2; exit 1 ;;
  esac
  shift
done
POLL=${SGB_GATE_POLL:-2}
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"

FACTORY="$ROOT/sgb-orchestrator"
CFG="$FACTORY/config.json"
SCHEMA="$HERE/schemas/step.json"
STATE="$SPEC/state.json"
RUNS="$SPEC/raw"   # gitignored: raw claude output, command outputs, run.lock, decision.json
LOG="$SPEC/factory.log"
FEEDBACK_LOG="$SPEC/feedback.md"
SLUG=$(basename "$SPEC")
NUM=${SLUG#task-}
[[ $NUM =~ ^[1-9][0-9]*$ && $(basename "$(dirname "$SPEC")") == runs ]] || { echo "factory.sh: not a run folder: $SPEC" >&2; exit 1; }
USERDIR=$(dirname "$(dirname "$SPEC")")
DECISION="$RUNS/decision.json"
MAX_DEPTH=5   # how deeply Workflow steps may nest
mkdir -p "$RUNS" "$SPEC/logs"

# ── helpers ──────────────────────────────────────────────────────────────────
cfg()     { jq -r "$1" "$CFG"; }
st()      { jq -r "$@" "$STATE"; }
set_st()  { local t; t=$(mktemp); jq "$@" "$STATE" > "$t" && mv "$t" "$STATE"; }
log()     { printf '%s %s\n' "$(date '+%F %T')" "$*" | tee -a "$LOG" >&2; }
die()     { log "ERROR: $*"; exit 1; }
has_err() { jq -e 'has("error")' >/dev/null; }   # reads JSON on stdin
flag()    { st --arg d "$1" '.flags[$d] // false'; }

# model ROLE_OR_LABEL...: first non-empty model in config for the given keys
model() {
  local keys; keys=$(printf '%s\n' "$@" | jq -R . | jq -sc .)
  jq -r --argjson k "$keys" '[.models[$k[]]?] | map(select(. != null and . != "")) | .[0] // empty' "$CFG"
}

spent() {
  local f=("$RUNS"/*.json)
  (( ${#f[@]} )) || { echo 0; return; }
  jq -s 'map(.total_cost_usd // 0) | add * 100 | round / 100' "${f[@]}"
}

# limit SECS CMD...: run CMD, stopped after SECS seconds (no limit if SECS is empty).
# Returns CMD's exit code, or 124 if it ran out of time.
limit() {
  local secs=$1 t pid w code=0 hit; shift
  [[ -n $secs ]] || { "$@"; return; }
  for t in timeout gtimeout; do
    if command -v "$t" >/dev/null; then
      "$t" -k 5 "$secs" "$@" || code=$?   # stops the command and everything it started
      (( code == 137 )) && code=124
      return "$code"
    fi
  done
  # no timeout(1) (macOS without coreutils): a watchdog stops the command and its direct children
  hit=$(mktemp)
  "$@" & pid=$!
  ( trap 'kill "$s" 2>/dev/null; exit 0' TERM
    sleep "$secs" & s=$!; wait "$s"
    echo 1 > "$hit"; kids=$(pgrep -P "$pid" || true)
    kill -TERM "$pid" $kids 2>/dev/null; sleep 2; kill -KILL "$pid" $kids 2>/dev/null || true ) </dev/null >/dev/null 2>&1 &
  w=$!
  wait "$pid" || code=$?
  kill -TERM "$w" 2>/dev/null || true; wait "$w" 2>/dev/null || true
  [[ -s $hit ]] && code=124
  rm -f "$hit"
  return "$code"
}

# ── the task ─────────────────────────────────────────────────────────────────
# The task can move from tasks.md to the archive while it runs, so it's looked up each time.
HEADING="^## [Tt][Aa][Ss][Kk]([[:blank:]]+|[[:blank:]]*-[[:blank:]]*)$NUM([^0-9]|\$)"   # "## Task 3: …" or "## task-3"

task_file() {   # the file holding "## Task N" (tasks.md, else an archive file), or nothing
  local f
  for f in "$USERDIR/tasks.md" "$USERDIR"/archive/*-archive.md; do
    grep -qE "$HEADING" "$f" 2>/dev/null && { printf '%s' "$f"; return; }
  done
  return 0
}

task_section() {   # the task's section: its heading up to the next task (or "## Next") heading
  local f; f=$(task_file)
  [[ -n $f ]] || return 0
  awk -v h="$HEADING" '/^## ([Tt][Aa][Ss][Kk]([ \t]|:|-|$)|[Nn][Ee][Xx][Tt]([ \t]|:|$))/ { if (on) exit; if ($0 ~ h) on=1 } on { print }' "$f"
}

task_ref() {   # how prompts name the task
  printf 'Task %s in %s' "$NUM" "$(task_file)"
}

task_specs() {   # the spec files and folders the task links to under specs/, or a note that it has none
  local s list=()
  while read -r s; do
    s=${s%.}
    if [[ -e $USERDIR/$s ]]; then list+=("$USERDIR/$s"); fi
  done < <(task_section | grep -oE 'specs/[A-Za-z0-9._/-]+' | sort -u)
  if (( ${#list[@]} )); then printf '%s' "${list[*]}"
  else printf 'none (%s is the whole spec)' "$(task_ref)"; fi
}

# ── config and workflows ─────────────────────────────────────────────────────
MAIN=$(cfg '.main_branch // "main"')
TEST_CMD=$(cfg '.test_command // "true"')
BUILDER_TOOLS=$(cfg '.tools.builder | join(",")')
REVIEWER_TOOLS=$(cfg '.tools.reviewer | join(",")')
RUN_BUDGET=$(cfg '.limits.max_cost_per_run_usd // 10')
EXCLUDE=":(exclude)sgb-orchestrator/tasks"   # task lists, specs and run files aren't part of the change

[[ $(git branch --show-current) != "$MAIN" ]] || die "refusing to run on $MAIN; use a feature branch or worktree"
[[ -n $(task_file) || -f $STATE ]] || die "there's no \"## Task $NUM\" in $USERDIR/tasks.md or its archive"

wf_file() {   # NAME: the workflow's file (the repo's, else the built-in default), or nothing
  if [[ -f $FACTORY/workflows/$1.json ]]; then printf '%s' "$FACTORY/workflows/$1.json"
  elif [[ $1 == default ]]; then printf '%s' "$HERE/../templates/workflows/default.json"; fi
}

load_wf() {   # NAME: make it the workflow the step helpers read
  WF_NAME=$1
  WF=$(wf_file "$1")
  [[ -n $WF ]] || die "workflow \"$1\" not found ($FACTORY/workflows/$1.json)"
  jq -e '.nodes and .edges and .start' "$WF" >/dev/null || die "$WF isn't a valid workflow"
}

# nf NODE FIELD: one field of a step, or empty (lists are joined with spaces)
nf() { jq -r --arg id "$1" --arg k "$2" '(.nodes[] | select(.id == $id) | .[$k]) // empty | if type == "array" then join(" ") else tostring end' "$WF"; }
# nl NODE FIELD: a list field of a step, one item per line
nl() { jq -r --arg id "$1" --arg k "$2" '(.nodes[] | select(.id == $id) | .[$k]) // empty | if type == "array" then .[] else . end' "$WF"; }
# nj NODE FIELD: a field of a step as JSON (null if unset)
nj() { jq -c --arg id "$1" --arg k "$2" 'first(.nodes[] | select(.id == $id) | .[$k]) // null' "$WF"; }
title() { local t; t=$(nf "$1" title); printf '%s' "${t:-$1}"; }
has_arrow() { jq -e --arg f "$1" --arg o "$2" 'any(.edges[]; .from == $f and .on == $o)' "$WF" >/dev/null; }

if [[ -f $STATE ]]; then
  # a run keeps the workflow it started with (inside a Workflow step, that's the bottom of the stack)
  started=$(st '.stack[0].workflow // .workflow // "default"')
  [[ -z $WF_ARG || $WF_ARG == "$started" ]] || die "this run already uses workflow \"$started\"; delete $SPEC/ to start over with \"$WF_ARG\""
  load_wf "$(st '.workflow // "default"')"
else
  name=$WF_ARG
  [[ -n $name ]] || name=$(task_section | sed -nE 's/^[Ww]orkflow:[ \t]*([a-z0-9][a-z0-9-]*)[ \t]*$/\1/p' | head -1)
  load_wf "${name:-default}"
  jq -n --arg h "$(git rev-parse HEAD)" --arg wf "$WF_NAME" --arg start "$(jq -r .start "$WF")" \
    --argjson inputs "$(jq -c '.inputs // {} | map_values(tostring)' "$WF")" \
    '{workflow:$wf, node:$start, stack:[], waiting_on:null, waiting_kind:null, waiting_outcome:null, base_sha:$h,
      builder_session:null, counts:{}, flags:{}, inputs:$inputs, outputs:{}, feedback:null, last_log:null}' > "$STATE"
fi
# Billed per token only with an API key or a cloud provider; on a Claude subscription,
# total_cost_usd is just an API-price estimate, so it's never shown as a cost.
if [[ -n ${ANTHROPIC_API_KEY:-} || -n ${ANTHROPIC_AUTH_TOKEN:-} || -n ${CLAUDE_CODE_USE_BEDROCK:-} || -n ${CLAUDE_CODE_USE_VERTEX:-} ]]; then
  set_st '.api_billing = true'
else
  set_st '.api_billing = false'
fi
# run inputs: --set key=value. An input named after a decision, set to true, makes that decision.
for kv in "${SETS[@]}"; do
  [[ $kv =~ ^([A-Za-z][A-Za-z0-9_]*)=(.*)$ ]] || die "--set takes key=value (got \"$kv\")"
  set_st --arg k "${BASH_REMATCH[1]}" --arg v "${BASH_REMATCH[2]}" '.inputs[$k] = $v'
  log "input: ${BASH_REMATCH[1]}=${BASH_REMATCH[2]}"
done
set_st --argjson d "$(jq -c '.decisions // {} | keys' "$WF")" \
  '.flags += ((.inputs // {}) | with_entries(select(.key as $k | ($d | index($k)) and .value == "true") | .value = true))'
BASE=$(st .base_sha)
CHANGES="\`git diff $BASE -- . '$EXCLUDE'\` (everything since the run started, committed or not) and \`git status --short\` for new files"

# subst TEXT: fill in the placeholders
#   {task}     "Task N in <file>"            {tasks}     the file holding the task (tasks.md or an archive)
#   {spec}     the specs/ files it links      {run}       the run folder (logs/, feedback.md …)
#   {changes}  how to see the change set      {feedback}  what the previous step passed on
#   {decided}  the decisions made so far      {last_log}  the latest command log
#   {test_command}                            {input.<key>}  a run input
#   {out.<step>}  a step's feedback (Skill) or the end of its output (Command)
#   {out.<step>.<key>}  a value a Command step wrote to $SGB_OUTPUT
subst() {
  local s=$1
  if [[ $s == *'{out.'* || $s == *'{input.'* ]]; then
    s=$(jq -rn --arg s "$s" --slurpfile st "$STATE" '$st[0] as $S | $s | gsub("\\{(?<kind>out|input)\\.(?<a>[A-Za-z0-9_-]+)(\\.(?<b>[A-Za-z0-9_]+))?\\}";
      if .kind == "input" then ($S.inputs[.a] // "")
      else ($S.outputs[.a] // {}) as $o | (if .b then $o[.b] else $o.text end) // "" end | tostring)')
  fi
  s=${s//"{task}"/$(task_ref)}
  s=${s//"{tasks}"/$(task_file)}
  s=${s//"{spec}"/$(task_specs)}
  s=${s//"{run}"/$SPEC}
  s=${s//"{changes}"/$CHANGES}
  s=${s//"{decided}"/$(st '[.flags | to_entries[] | select(.value) | .key] | if length == 0 then "none" else join(", ") end')}
  s=${s//"{last_log}"/$(st '.last_log // "the latest log in logs/"')}
  s=${s//"{test_command}"/$TEST_CMD}
  s=${s//"{feedback}"/$(st '.feedback.text // "(none)"')}
  printf '%s' "$s"
}

# feedback FROM TEXT: what the next step gets (empty TEXT clears it); also kept in feedback.md
feedback() {
  if [[ -z ${2//[[:space:]]/} ]]; then set_st '.feedback=null'; return; fi
  set_st --arg f "$1" --arg t "$2" '.feedback={from:$f, text:$t}'
  printf '## %s · %s\n\n%s\n\n' "$(date '+%F %T')" "$1" "$2" >> "$FEEDBACK_LOG"
}

# ── claude runner ────────────────────────────────────────────────────────────
# ask ROLE LABEL PROMPT SCHEMA [MODEL] [EXTRA_TOOLS] [TIMEOUT]: prints the validated structured reply as JSON
#   builder  : resumes the builder session; may edit
#   writer   : fresh; may edit
#   reviewer : fresh; read-only
ask() {
  local role=$1 label=$2 prompt=$3 schema=$4 m=${5:-} extra=${6:-} secs=${7:-} resume="" f sid tools code=0
  local flags=(--output-format json --json-schema "$schema" --max-budget-usd "$RUN_BUDGET" --permission-mode dontAsk)
  case $role in
    builder)  tools=$BUILDER_TOOLS; m=${m:-$(model "$label" builder)}; resume=$(st '.builder_session // empty') ;;
    writer)   tools=$BUILDER_TOOLS; m=${m:-$(model "$label" writer)} ;;
    reviewer) tools=$REVIEWER_TOOLS; m=${m:-$(model "$label" reviewer)}
              flags+=(--disallowedTools "Edit,Write,NotebookEdit") ;;
    *) die "unknown role $role" ;;
  esac
  [[ -n $extra ]] && tools+=",$extra"
  flags+=(--allowedTools "$tools")
  [[ -n $m ]] && flags+=(--model "$m")
  [[ -n $resume ]] && flags+=(--resume "$resume")

  f="$RUNS/$(date +%Y%m%d-%H%M%S)-$$-$RANDOM-$label.json"
  limit "$secs" claude -p "$prompt" "${flags[@]}" > "$f" 2>>"$LOG" || code=$?
  if (( code == 124 )); then jq -nc --arg f "$f" --arg s "$secs" '{error:"timed out after \($s)s", run:$f}'; return; fi
  (( code == 0 )) || log "WARN: $label exited $code ($f)"

  if [[ $role == builder ]]; then
    sid=$(jq -r '.session_id // empty' "$f" 2>/dev/null || true)
    [[ -n $sid ]] && set_st --arg s "$sid" '.builder_session=$s'
  fi
  jq -ce '.structured_output // empty' "$f" 2>/dev/null \
    || jq -nc --arg f "$f" '{error:"no structured output", run:$f}'
}

# ── prompts ──────────────────────────────────────────────────────────────────
FRESH="You are starting fresh with no prior context on this work, like a teammate opening a PR cold. Rebuild context only from the files and commands named here and the repository itself."

skills_line() {   # NODE: which skills the step uses. An entry is a skill name in .claude/skills/,
                  # a pattern of names (review-*), or a path to a file or folder of instructions
  local e names=() files=() d
  while IFS= read -r e; do
    [[ -n $e ]] || continue
    if [[ $e == */* || $e == *.md ]]; then
      [[ -e $e ]] || log "WARN: $(title "$1"): $e doesn't exist"
      files+=("$e")
    elif [[ $e == *'*'* ]]; then
      for d in .claude/skills/$e/; do [[ -f $d/SKILL.md ]] && names+=("$(basename "$d")"); done
    else
      names+=("$e")
    fi
  done < <(nl "$1" skills; nl "$1" skill)
  (( ${#names[@]} )) && printf 'Use these skills: %s.\n' "$(IFS=,; echo "${names[*]}" | sed 's/,/, /g')"
  (( ${#files[@]} )) && printf 'Read and follow these instructions (files, or every file in the folder): %s\n' "${files[*]}"
  return 0
}

p_skill() {   # NODE
  local prompt session ro decides d outcomes
  prompt=$(subst "$(nf "$1" prompt)"); session=$(nf "$1" session); ro=$(nf "$1" readOnly)
  [[ $session == fresh || $ro == true ]] && printf '%s\n' "$FRESH"
  skills_line "$1"
  printf 'The task: %s (the "%s" section, with every checkbox under it; specs it links: %s). Work on that task only.\n' "$(task_ref)" "$(task_section | head -1)" "$(task_specs)"
  printf 'Optional: earlier tasks in %s and %s/archive/ (and everyone'"'"'s, in sgb-orchestrator/tasks/*/) record what was done and why. Look there only if you think related work was done before; otherwise skip it.\n' "$USERDIR/tasks.md" "$USERDIR"
  [[ $(nf "$1" changes) == true ]] && printf 'The changes to work from: %s.\n' "$CHANGES"
  if [[ -n $(st '.feedback.text // empty') ]]; then
    printf '\nFeedback from the previous step (%s):\n%s\n\n' "$(st .feedback.from)" "$(st .feedback.text)"
  fi
  [[ -n $prompt ]] && printf '%s\n' "$prompt"
  decides=$(nl "$1" decides)
  if [[ -n $decides ]]; then
    printf '\nDecide each of these for the rest of this run and report it in flags, true or false. Steps that depend on a decision are skipped unless it is true, so say true only when the reason clearly applies:\n'
    while IFS= read -r d; do
      printf -- '- %s: %s\n' "$d" "$(jq -r --arg d "$d" '.decisions[$d] // "(no description)"' "$WF")"
    done <<<"$decides"
  fi
  [[ $ro == true ]] && printf "\nDon't edit files."
  outcomes=$(jq -r --arg id "$1" 'first(.nodes[] | select(.id == $id)) | .outcomes // {} | to_entries[] | "- \(.key): \(.value)"' "$WF")
  if [[ -n $outcomes ]]; then
    printf '\nReply with the outcome that fits:\n- pass: done, and none of the others apply\n%s\n- fail: blocked by something a person must resolve, with the reason in feedback\nUse feedback, briefly, for what the next step should know.\n' "$outcomes"
  elif [[ $ro == true && $(nf "$1" changes) == true ]]; then
    printf " Reply with outcome \"fail\" if something must change before the work goes further, with each problem in feedback (file:line, what's wrong, the fix); otherwise \"pass\", with anything worth passing on in feedback.\n"
  else
    printf '\nReply with outcome "pass" when this step is done, or "fail" only if you are blocked by something a person must resolve, with the reason in feedback. Otherwise use feedback, briefly, for what the next step should know.\n'
  fi
}

schema_for() {   # NODE: step.json, with the step's outcomes, and its decisions as required boolean flags
  local d o
  d=$(nl "$1" decides | jq -R . | jq -sc 'map(select(. != ""))')
  o=$(jq -c --arg id "$1" '["pass", "fail"] + (first(.nodes[] | select(.id == $id)) | .outcomes // {} | keys)' "$WF")
  jq -c --argjson d "$d" --argjson o "$o" '.properties.outcome.enum = $o
    | if ($d | length) == 0 then del(.properties.flags) else
      .required += ["flags"]
      | .properties.flags = {type:"object", required:$d, properties:($d | map({(.): {type:"boolean"}}) | add)}
    end' "$SCHEMA"
}

# ── steps ────────────────────────────────────────────────────────────────────
# step_<type> NODE prints a result, without touching the run's state (so steps can run in parallel):
#   {outcome, feedback, text, flags, outputs, log}
# text is what {out.<step>} gives; record() and the main loop apply the result.

step_skill() {   # NODE
  local role=builder j
  [[ $(nf "$1" session) == fresh ]] && role=writer
  [[ $(nf "$1" readOnly) == true ]] && role=reviewer
  j=$(ask "$role" "$1" "$(p_skill "$1")" "$(schema_for "$1")" "$(subst "$(nf "$1" model)")" "$(nl "$1" tools | paste -sd, -)" "$(nf "$1" timeout)")
  if has_err <<<"$j"; then
    log "$(title "$1") failed: $j"
    jq -nc --arg t "$(title "$1") didn't finish: $(jq -r .error <<<"$j")" '{outcome:"fail", feedback:$t, text:$t, flags:{}, outputs:{}}'
    return
  fi
  jq -c '{outcome, feedback:(.feedback // ""), text:(.feedback // ""), flags:(.flags // {}), outputs:{}}' <<<"$j"
}

step_command() {   # NODE
  local cmd out kv n=1 code=0 o tail_ fb=""
  cmd=$(subst "$(nf "$1" run)")
  while [[ -e $SPEC/logs/$1-$n.log ]]; do n=$((n + 1)); done
  out="$SPEC/logs/$1-$n.log"
  kv="$RUNS/$1-$n.out"
  : > "$kv"
  limit "$(nf "$1" timeout)" env SGB_OUTPUT="$kv" SGB_TASK="$NUM" SGB_TASK_FILE="$(task_file)" SGB_RUN="$SPEC" \
    SGB_BASE="$BASE" SGB_STEP="$1" SGB_FEEDBACK="$(st '.feedback.text // ""')" bash -c "$cmd" > "$out" 2>&1 || code=$?
  # the outcome: an `exits` entry for the code, else pass on 0 and fail otherwise; outcome=… in $SGB_OUTPUT wins
  o=$(jq -r --arg id "$1" --arg c "$code" 'first(.nodes[] | select(.id == $id)) | .exits // {} | .[$c] // empty' "$WF")
  [[ -n $o ]] || o=$([[ $code == 0 ]] && echo pass || echo fail)
  tail_=$(tail -n 40 "$out")
  if (( code == 124 )); then fb=$(printf '`%s` timed out after %ss. Full output: %s. The last 40 lines:\n%s' "$cmd" "$(nf "$1" timeout)" "$out" "$tail_")
  elif (( code != 0 )); then fb=$(printf '`%s` failed (exit %s). Full output: %s. The last 40 lines:\n%s' "$cmd" "$code" "$out" "$tail_")
  elif [[ $(nf "$1" sendOutput) == true ]]; then fb=$(printf '`%s` output (full: %s), the last 40 lines:\n%s' "$cmd" "$out" "$tail_")
  fi
  jq -Rn --arg o "$o" --arg fb "$fb" --arg text "$tail_" --arg log "$out" --argjson dec "$(nj "$1" decides)" '
    [inputs | capture("^(?<k>[A-Za-z_][A-Za-z0-9_]*)=(?<v>.*)$")] as $kv
    | ($dec // []) as $dec
    | ($kv | map(select(.k == "outcome")) | last | .v) as $ov
    | {outcome: ($ov // $o), feedback: $fb, text: $text, log: $log,
       flags: ($kv | map(select(.k as $k | $dec | index($k))) | map({(.k): (.v == "true")}) | add // {}),
       outputs: ($kv | map(select(.k != "outcome" and (.k as $k | $dec | index($k) | not))) | map({(.k): .v}) | add // {})}' < "$kv"
}

step_parallel() {   # NODE: run its steps at once; it passes when they all pass
  local b w dir all=pass fb="" r o t bs=() pids=() p
  dir=$(mktemp -d)
  while IFS= read -r b; do
    [[ -n $b ]] || continue
    w=$(nf "$b" when)
    if [[ -n $w && $(flag "$w") != true ]]; then log "skip: $b ($(title "$b"): $w wasn't decided)"; continue; fi
    log "branch: $b ($(title "$b"))"
    run_step "$b" > "$dir/$b.json" &
    pids+=("$!"); bs+=("$b")
  done < <(nl "$1" steps)
  for p in "${pids[@]}"; do wait "$p" || true; done
  for b in "${bs[@]}"; do
    r=$(cat "$dir/$b.json")
    [[ -n $r ]] || r=$(jq -nc --arg t "$(title "$b") stopped without a result" '{outcome:"fail", feedback:$t, text:$t}')
    o=$(record "$b" "$r")
    [[ $o == pass ]] || all=fail
    t=$(jq -r '.feedback // ""' <<<"$r")
    [[ -n ${t//[[:space:]]/} ]] && fb+="### $(title "$b") ($o)"$'\n'"$t"$'\n\n'
  done
  rm -rf "$dir"
  jq -nc --arg o "$all" --arg f "$fb" '{outcome:$o, feedback:$f, text:$f, flags:{}, outputs:{}}'
}

run_step() {   # NODE: run a skill, command or parallel step, retrying a fail up to `retries` times
  local r tries i=0
  tries=$(nf "$1" retries); tries=${tries:-0}
  while :; do
    r=$("step_$(nf "$1" type)" "$1")
    if [[ $(jq -r .outcome <<<"$r") != fail ]] || (( i >= tries )); then printf '%s' "$r"; return; fi
    i=$((i + 1))
    log "$(title "$1"): failed; trying again ($i of $tries)"
  done
}

# record NODE RESULT: keep a step's decisions and output in the run; prints its outcome
record() {
  local node=$1 r=$2 o lg
  o=$(jq -r .outcome <<<"$r")
  if [[ $(jq -r '.flags // {} | length' <<<"$r") != 0 ]]; then
    # a decision, once made, holds for the rest of the run
    set_st --argjson f "$(jq -c '.flags' <<<"$r")" '.flags = (.flags + ($f | with_entries(select(.value == true))))'
    log "decided: $(jq -r '.flags | to_entries | map("\(.key)=\(.value)") | join(" ")' <<<"$r")"
  fi
  set_st --arg n "$node" --argjson r "$r" '.outputs[$n] = (($r.outputs // {}) + {text: ($r.text // $r.feedback // "")})
    | if $r.log then .last_log = $r.log else . end'
  lg=$(jq -r '.log // empty' <<<"$r")
  if [[ -n $lg ]]; then
    case $o in pass) log "$(title "$node"): passed ($lg)" ;; fail) log "$(title "$node"): failed ($lg)" ;; *) log "$(title "$node"): $o ($lg)" ;; esac
  elif [[ $o != pass ]]; then
    log "$(title "$node"): $o: $(jq -r '.feedback // ""' <<<"$r" | head -c 500)"
  fi
  printf '%s' "$o"
}

# ── waiting for a person ─────────────────────────────────────────────────────
take_decision() {   # NODE: print the person's decision for this step and remove it (nothing if undecided).
                    # A note that came with it becomes the feedback for the next step.
  local o
  [[ -f $DECISION ]] || return 0
  o=$(jq -r --arg n "$1" 'select(.node == $n) | .outcome // empty' "$DECISION" 2>/dev/null || true)
  [[ -n $o ]] || return 0
  feedback "a person, at $(title "$1")" "$(jq -r '.note // ""' "$DECISION")"
  rm -f "$DECISION"
  printf '%s' "$o"
}

# wait_for NODE KIND REASON: KIND is gate or stuck. The decision is in raw/decision.json:
# sgb approve → "approved" (gate) or "pass" (stuck); sgb changes → "changes" or "retry";
# sgb choose → one of the gate's choices. Prints the decision.
wait_for() {
  local node=$1 kind=$2 reason=$3 o=""
  if [[ $(st '.waiting_on // empty') != "$reason" ]]; then
    set_st --arg r "$reason" --arg k "$kind" '.waiting_on=$r | .waiting_kind=$k'
    log "WAITING: $reason"
  fi
  [[ -z $NO_WAIT ]] || exit 10
  local choices; choices=$(jq -r --arg id "$node" 'first(.nodes[] | select(.id == $id)) | .choices // {} | keys | join("|")' "$WF")
  printf '\n⏸  Waiting on you at "%s": %s\n   Decide with: sgb approve %s  or  sgb changes %s "<note>"%s  (or click the step in the dashboard).\n   Ctrl-C stops waiting; sgb run %s picks up here.\n\n' \
    "$(title "$node")" "$reason" "$NUM" "$NUM" "$([[ $kind == gate && -n $choices ]] && printf '  or  sgb choose %s <%s>' "$NUM" "$choices")" "$NUM" >&2
  while :; do
    o=$(take_decision "$node")
    [[ -n $o ]] && break
    sleep "$POLL"
  done
  set_st '.waiting_on=null | .waiting_kind=null'
  log "decided at $(title "$node"): $o"
  echo "$o"
}

# stuck NODE OUTCOME REASON: an outcome the workflow doesn't route; a person decides
stuck() {
  set_st --arg o "$2" '.waiting_outcome=$o'
  local d; d=$(wait_for "$1" stuck "$3")
  set_st '.waiting_outcome=null'
  case $d in
    pass)  follow "$1" pass ;;
    *)     log "running $(title "$1") again" ;;   # retry: stay on this step
  esac
}

# follow NODE OUTCOME: take the arrow for this outcome, or wait for a person
follow() {
  local node=$1 o=$2 edge to key n max
  edge=$(jq -c --arg f "$node" --arg o "$o" 'first(.edges[] | select(.from == $f and .on == $o)) // empty' "$WF")
  if [[ -z $edge ]]; then
    stuck "$node" "$o" "$(title "$node") ended \"$o\" and the workflow has no arrow for that. Fix what's needed, then approve to continue as passed, or request changes to run it again."
    return
  fi
  to=$(jq -r .to <<<"$edge"); max=$(jq -r '.max // empty' <<<"$edge")
  key="$WF_NAME/$node>$to:$o"
  n=$(st --arg k "$key" '.counts[$k] // 0')
  if [[ -n $max ]] && (( n >= max )); then
    set_st --arg k "$key" '.counts[$k] = 0'
    stuck "$node" "$o" "$(title "$node") → $(title "$to") has run $max times (its limit). Fix what's needed, then approve to continue as passed, or request changes to run $(title "$node") again."
    return
  fi
  rm -f "$DECISION"   # a decision is for the step it was made at
  set_st --arg k "$key" --argjson n "$((n + 1))" --arg to "$to" '.counts[$k] = $n | .node = $to | .waiting_on = null | .waiting_kind = null'
  log "-> $to"
}

# ── main loop ────────────────────────────────────────────────────────────────
log "run: workflow $WF_NAME at $(st .node)"
while :; do
  MAX_COST=$(cfg '.limits.max_cost_usd // 50')
  if jq -en --argjson s "$(spent)" --argjson m "$MAX_COST" '$s > $m' >/dev/null; then
    if [[ $(st '.api_billing') == true ]]; then capped="Cost cap reached (\$$(spent) of \$$MAX_COST)"; else capped="Usage cap reached"; fi
    wait_for "$(st .node)" stuck "$capped. Raise limits.max_cost_usd in sgb-orchestrator/config.json, then approve." >/dev/null
    continue
  fi
  [[ $(st '.workflow') == "$WF_NAME" ]] || load_wf "$(st '.workflow')"
  NODE=$(st .node)
  TYPE=$(nf "$NODE" type)
  [[ -n $TYPE ]] || die "step \"$NODE\" isn't in workflow $WF_NAME"

  # resumed while waiting on a person after an unrouted outcome: keep waiting
  if [[ $(st '.waiting_kind // empty') == stuck && -n $(st '.waiting_outcome // empty') ]]; then
    stuck "$NODE" "$(st .waiting_outcome)" "$(st .waiting_on)"
    continue
  fi

  # a step that depends on a decision nobody made is skipped: it follows its "skipped" arrow,
  # else counts as passed (approved, for a gate)
  WHEN=$(nf "$NODE" when)
  if [[ -n $WHEN && $TYPE != end && $(flag "$WHEN") != true ]]; then
    log "skip: $NODE ($(title "$NODE"): $WHEN wasn't decided)"
    if has_arrow "$NODE" skipped; then follow "$NODE" skipped
    else follow "$NODE" "$([[ $TYPE == gate ]] && echo approved || echo pass)"; fi
    continue
  fi

  case $TYPE in
    end)
      if [[ $(st '.stack | length') != 0 ]]; then
        # the end of a workflow a Workflow step started: back to that step, with this End's outcome
        o=$(nf "$NODE" outcome); o=${o:-pass}
        frame=$(st -c '.stack[-1]')
        caller=$(jq -r .step <<<"$frame")
        set_st --arg w "$(jq -r .workflow <<<"$frame")" --arg s "$caller" '.stack |= .[:-1] | .workflow = $w | .node = $s'
        load_wf "$(st .workflow)"
        log "back in workflow $WF_NAME: $(title "$caller") ended \"$o\""
        follow "$caller" "$o"
        continue
      fi
      if [[ $(st '.api_billing') == true ]]; then log "Done. Total cost \$$(spent)."; else log "Done."; fi
      if [[ $(nf "$NODE" keep) != true ]]; then
        rm -rf "$SPEC"
        printf 'Removed the run folder %s; the task says what was done.\n' "$SPEC" >&2
      fi
      exit 0 ;;
    gate)
      o=$(take_decision "$NODE")
      if [[ -z $o ]]; then
        msg=$(subst "$(nf "$NODE" message)")
        o=$(wait_for "$NODE" gate "${msg:-Check the work so far and approve it, or request changes.}")
      fi
      follow "$NODE" "$o" ;;
    workflow)
      child=$(nf "$NODE" workflow)
      (( $(st '.stack | length') < MAX_DEPTH )) || die "Workflow steps nest more than $MAX_DEPTH deep (at $(title "$NODE"))"
      f=$(wf_file "$child")
      [[ -n $f ]] || die "$(title "$NODE"): workflow \"$child\" not found"
      log "step: $(title "$NODE") (workflow $child)"
      set_st --arg w "$WF_NAME" --arg s "$NODE" --arg c "$child" --arg start "$(jq -r .start "$f")" \
        --argjson defaults "$(jq -c '.inputs // {} | map_values(tostring)' "$f")" \
        '.stack += [{workflow:$w, step:$s}] | .workflow = $c | .node = $start | .inputs = ($defaults + .inputs)
         | .counts |= with_entries(select(.key | startswith($c + "/") | not))'
      load_wf "$child"
      log "-> $(st .node)" ;;
    skill|command|parallel)
      log "step: $(title "$NODE")"
      r=$(run_step "$NODE")
      o=$(record "$NODE" "$r")
      feedback "$(title "$NODE")" "$(jq -r '.feedback // ""' <<<"$r")"
      follow "$NODE" "$o" ;;
    *) die "unknown step type $TYPE" ;;
  esac
done
