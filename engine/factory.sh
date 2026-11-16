#!/usr/bin/env bash
# factory.sh: the sgb-orchestrator engine. Runs one task through its workflow.
# Normally started by `sgb run <N>`.
#
#   SGB_HOME=<package dir> engine/factory.sh sgb-orchestrator/tasks/<user>/runs/task-<N> [--no-wait]
#
# The task is the "## Task <N>" section of the user's tasks.md (or of an archive/<n>-archive.md
# file, once it has moved there). The argument is its run folder, where state, logs and
# feedback go. The workflow is sgb-orchestrator/workflows/<name>.json, where <name> comes from a
# `Workflow: <name>` line in the task (default "default"; without a repo file, the package's
# templates/workflows/default.json). See engine/workflow.js for the format.
#
# The script owns every decision: it runs a step, reads its outcome, and follows the arrow for
# that outcome. Each Skill step is one `claude -p` process with the step's skills: "builder"
# steps resume one shared session, "fresh" steps start clean. Each step's feedback (a review's
# findings, a failing test's output, a person's note) goes to the next step. Steps can decide
# the workflow's named decisions, and a step with `when: <decision>` is skipped unless that
# decision was made.
#
# At a gate, or when an outcome has no arrow, the run waits for a person (sgb approve /
# sgb changes, or the dashboard, which write raw/decision.json) and then carries on. With
# --no-wait it exits 10 instead, and the next `sgb run` resumes there. At an End step the run
# folder is deleted (unless the step says keep): the task's Result line is what's left.
#
# Exit codes: 0 done, 10 waiting on a person (--no-wait), 1 error.
# Requires: bash 4+, git, jq, claude.
set -euo pipefail
shopt -s nullglob

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SPEC=${1:?usage: factory.sh sgb-orchestrator/tasks/<user>/runs/task-<N> [--no-wait]}
SPEC=${SPEC%/}   # the run folder
NO_WAIT=$([[ ${2:-} == --no-wait ]] && echo 1 || true)
POLL=${SGB_GATE_POLL:-2}
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"

FACTORY="$ROOT/sgb-orchestrator"
CFG="$FACTORY/config.json"
SCHEMA="$HERE/schemas/step.json"
STATE="$SPEC/state.json"
RUNS="$SPEC/raw"   # gitignored: raw claude output, run.lock, decision.json
LOG="$SPEC/factory.log"
FEEDBACK_LOG="$SPEC/feedback.md"
SLUG=$(basename "$SPEC")
NUM=${SLUG#task-}
[[ $NUM =~ ^[1-9][0-9]*$ && $(basename "$(dirname "$SPEC")") == runs ]] || { echo "factory.sh: not a run folder: $SPEC" >&2; exit 1; }
USERDIR=$(dirname "$(dirname "$SPEC")")
DECISION="$RUNS/decision.json"
mkdir -p "$RUNS" "$SPEC/logs"

# ── helpers ──────────────────────────────────────────────────────────────────
cfg()     { jq -r "$1" "$CFG"; }
st()      { jq -r "$@" "$STATE"; }
set_st()  { local t; t=$(mktemp); jq "$@" "$STATE" > "$t" && mv "$t" "$STATE"; }
log()     { printf '%s %s\n' "$(date '+%F %T')" "$*" | tee -a "$LOG" >&2; }
die()     { log "ERROR: $*"; exit 1; }
has_err() { jq -e 'has("error")' >/dev/null; }   # reads JSON on stdin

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

# ── the task ─────────────────────────────────────────────────────────────────
# The task can move from tasks.md to the archive while it runs, so it's looked up each time.
HEADING="^## Task[[:blank:]]+$NUM([^0-9]|\$)"

task_file() {   # the file holding "## Task N" (tasks.md, else an archive file), or nothing
  local f
  for f in "$USERDIR/tasks.md" "$USERDIR"/archive/*-archive.md; do
    grep -qE "$HEADING" "$f" 2>/dev/null && { printf '%s' "$f"; return; }
  done
  return 0
}

task_section() {   # the task's section: its heading up to the next "## Task" heading
  local f; f=$(task_file)
  [[ -n $f ]] || return 0
  awk -v h="$HEADING" '/^## Task([ \t]|:|-|$)/ { if (on) exit; if ($0 ~ h) on=1 } on { print }' "$f"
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

# ── config and workflow ──────────────────────────────────────────────────────
MAIN=$(cfg '.main_branch // "main"')
TEST_CMD=$(cfg '.test_command // "true"')
BUILDER_TOOLS=$(cfg '.tools.builder | join(",")')
REVIEWER_TOOLS=$(cfg '.tools.reviewer | join(",")')
RUN_BUDGET=$(cfg '.limits.max_cost_per_run_usd // 10')
EXCLUDE=":(exclude)sgb-orchestrator/tasks"   # task lists, specs and run files aren't part of the change

[[ $(git branch --show-current) != "$MAIN" ]] || die "refusing to run on $MAIN; use a feature branch or worktree"
[[ -n $(task_file) || -f $STATE ]] || die "there's no \"## Task $NUM\" in $USERDIR/tasks.md or its archive"

if [[ -f $STATE ]]; then
  WF_NAME=$(st '.workflow // "default"')
else
  WF_NAME=$(task_section | sed -nE 's/^[Ww]orkflow:[ \t]*([a-z0-9][a-z0-9-]*)[ \t]*$/\1/p' | head -1)
  WF_NAME=${WF_NAME:-default}
fi
WF="$FACTORY/workflows/$WF_NAME.json"
if [[ ! -f $WF ]]; then
  [[ $WF_NAME == default ]] || die "workflow \"$WF_NAME\" not found ($WF)"
  WF="$HERE/../templates/workflows/default.json"
fi
jq -e '.nodes and .edges and .start' "$WF" >/dev/null || die "$WF isn't a valid workflow"

# nf NODE FIELD: one field of a step, or empty (lists are joined with spaces)
nf() { jq -r --arg id "$1" --arg k "$2" '(.nodes[] | select(.id == $id) | .[$k]) // empty | if type == "array" then join(" ") else tostring end' "$WF"; }
# nl NODE FIELD: a list field of a step, one item per line
nl() { jq -r --arg id "$1" --arg k "$2" '(.nodes[] | select(.id == $id) | .[$k]) // empty | if type == "array" then .[] else . end' "$WF"; }
title() { local t; t=$(nf "$1" title); printf '%s' "${t:-$1}"; }

if [[ ! -f $STATE ]]; then
  h=$(git rev-parse HEAD)
  jq -n --arg h "$h" --arg wf "$WF_NAME" --arg start "$(jq -r .start "$WF")" \
    '{workflow:$wf, node:$start, waiting_on:null, waiting_kind:null, waiting_outcome:null, base_sha:$h,
      builder_session:null, counts:{}, flags:{}, feedback:null, last_log:null}' > "$STATE"
fi
BASE=$(st .base_sha)
CHANGES="\`git diff $BASE -- . '$EXCLUDE'\` (everything since the run started, committed or not) and \`git status --short\` for new files"

# subst TEXT: fill in {task} {tasks} {spec} {run} {changes} {feedback} {last_log} {test_command}
#   {task}  "Task N in <file>"          {tasks}    the file holding the task (tasks.md or an archive)
#   {spec}  the specs/ files it links    {run}      the run folder (logs/, feedback.md …)
#   {changes} how to see the change set  {feedback} what the previous step passed on
subst() {
  local s=$1
  s=${s//"{task}"/$(task_ref)}
  s=${s//"{tasks}"/$(task_file)}
  s=${s//"{spec}"/$(task_specs)}
  s=${s//"{run}"/$SPEC}
  s=${s//"{changes}"/$CHANGES}
  s=${s//"{feedback}"/$(st '.feedback.text // "(none)"')}
  s=${s//"{last_log}"/$(st '.last_log // "the latest log in logs/"')}
  s=${s//"{test_command}"/$TEST_CMD}
  printf '%s' "$s"
}

# feedback FROM TEXT: what the next step gets (empty TEXT clears it); also kept in feedback.md
feedback() {
  if [[ -z ${2//[[:space:]]/} ]]; then set_st '.feedback=null'; return; fi
  set_st --arg f "$1" --arg t "$2" '.feedback={from:$f, text:$t}'
  printf '## %s · %s\n\n%s\n\n' "$(date '+%F %T')" "$1" "$2" >> "$FEEDBACK_LOG"
}

# ── claude runner ────────────────────────────────────────────────────────────
# ask ROLE LABEL PROMPT SCHEMA [MODEL] [EXTRA_TOOLS]: prints the validated structured reply as JSON
#   builder  : resumes the builder session; may edit
#   writer   : fresh; may edit
#   reviewer : fresh; read-only
ask() {
  local role=$1 label=$2 prompt=$3 schema=$4 m=${5:-} extra=${6:-} resume="" f sid tools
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
  claude -p "$prompt" "${flags[@]}" > "$f" 2>>"$LOG" || log "WARN: $label exited non-zero ($f)"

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
  local prompt session ro decides d
  prompt=$(subst "$(nf "$1" prompt)"); session=$(nf "$1" session); ro=$(nf "$1" readOnly)
  [[ $session == fresh || $ro == true ]] && printf '%s\n' "$FRESH"
  skills_line "$1"
  printf 'The task: %s (the "## Task %s" section; specs it links: %s). Work on that task only.\n' "$(task_ref)" "$NUM" "$(task_specs)"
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
  if [[ $ro == true && $(nf "$1" changes) == true ]]; then
    printf " Reply with outcome \"fail\" if something must change before the work goes further, with each problem in feedback (file:line, what's wrong, the fix); otherwise \"pass\", with anything worth passing on in feedback.\n"
  else
    printf '\nReply with outcome "pass" when this step is done, or "fail" only if you are blocked by something a person must resolve, with the reason in feedback. Otherwise use feedback, briefly, for what the next step should know.\n'
  fi
}

schema_for() {   # NODE: step.json, with the step's decisions as required boolean flags
  local d; d=$(nl "$1" decides | jq -R . | jq -sc 'map(select(. != ""))')
  jq -c --argjson d "$d" 'if ($d | length) == 0 then del(.properties.flags) else
      .required += ["flags"]
      | .properties.flags = {type:"object", required:$d, properties:($d | map({(.): {type:"boolean"}}) | add)}
    end' "$SCHEMA"
}

# ── steps ────────────────────────────────────────────────────────────────────
# Each prints its outcome (pass | fail) on stdout; everything else goes to the log.

step_skill() {   # NODE
  local role=builder j t
  [[ $(nf "$1" session) == fresh ]] && role=writer
  [[ $(nf "$1" readOnly) == true ]] && role=reviewer
  j=$(ask "$role" "$1" "$(p_skill "$1")" "$(schema_for "$1")" "$(nf "$1" model)" "$(nl "$1" tools | paste -sd, -)")
  if has_err <<<"$j"; then log "$(title "$1") failed: $j"; feedback "$(title "$1")" ""; echo fail; return; fi
  if [[ $(jq -r '.flags // {} | length' <<<"$j") != 0 ]]; then
    # a decision, once made, holds for the rest of the run
    set_st --argjson f "$(jq -c '.flags' <<<"$j")" '.flags = (.flags + ($f | with_entries(select(.value == true))))'
    log "decided: $(jq -r '.flags | to_entries | map("\(.key)=\(.value)") | join(" ")' <<<"$j")"
  fi
  t=$(jq -r '.feedback // ""' <<<"$j")
  feedback "$(title "$1")" "$t"
  if [[ $(jq -r .outcome <<<"$j") == pass ]]; then echo pass; return; fi
  log "$(title "$1"): fail: $t"
  echo fail
}

step_command() {   # NODE
  local cmd out n code=0
  cmd=$(subst "$(nf "$1" run)")
  n=$(( $(st --arg k "run:$1" '.counts[$k] // 0') + 1 ))
  set_st --arg k "run:$1" --argjson n "$n" '.counts[$k] = $n'
  out="$SPEC/logs/$1-$n.log"
  set_st --arg l "$out" '.last_log=$l'
  bash -c "$cmd" > "$out" 2>&1 || code=$?
  if (( code == 0 )); then log "$(title "$1"): passed ($out)"; feedback "$(title "$1")" ""; echo pass; return; fi
  log "$(title "$1"): failed ($out)"
  feedback "$(title "$1")" "$(printf '`%s` failed (exit %s). Full output: %s. The last 40 lines:\n%s' "$cmd" "$code" "$out" "$(tail -n 40 "$out")")"
  echo fail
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
# sgb approve → "approved" (gate) or "pass" (stuck); sgb changes → "changes" or "retry".
# Prints the decision.
wait_for() {
  local node=$1 kind=$2 reason=$3 o=""
  if [[ $(st '.waiting_on // empty') != "$reason" ]]; then
    set_st --arg r "$reason" --arg k "$kind" '.waiting_on=$r | .waiting_kind=$k'
    log "WAITING: $reason"
  fi
  [[ -z $NO_WAIT ]] || exit 10
  printf '\n⏸  Waiting on you at "%s": %s\n   Decide with: sgb approve %s  or  sgb changes %s "<note>"  (or click the step in the dashboard).\n   Ctrl-C stops waiting; sgb run %s picks up here.\n\n' \
    "$(title "$node")" "$reason" "$NUM" "$NUM" "$NUM" >&2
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
  key="$node>$to:$o"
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
    wait_for "$(st .node)" stuck "Cost cap reached (\$$(spent) of \$$MAX_COST). Raise limits.max_cost_usd in sgb-orchestrator/config.json, then approve." >/dev/null
    continue
  fi
  NODE=$(st .node)
  TYPE=$(nf "$NODE" type)
  [[ -n $TYPE ]] || die "step \"$NODE\" isn't in workflow $WF_NAME"

  # resumed while waiting on a person after an unrouted outcome: keep waiting
  if [[ $(st '.waiting_kind // empty') == stuck && -n $(st '.waiting_outcome // empty') ]]; then
    stuck "$NODE" "$(st .waiting_outcome)" "$(st .waiting_on)"
    continue
  fi

  # a step that depends on a decision nobody made is skipped, and counts as passed
  WHEN=$(nf "$NODE" when)
  if [[ -n $WHEN && $TYPE != end && $(st --arg w "$WHEN" '.flags[$w] // false') != true ]]; then
    log "skip: $NODE ($(title "$NODE"): $WHEN wasn't decided)"
    follow "$NODE" "$([[ $TYPE == gate ]] && echo approved || echo pass)"
    continue
  fi

  case $TYPE in
    end)
      log "Done. Total cost \$$(spent)."
      if [[ $(nf "$NODE" keep) != true ]]; then
        rm -rf "$SPEC"
        printf 'Removed the run folder %s; the task'"'"'s Result line says what was done.\n' "$SPEC" >&2
      fi
      exit 0 ;;
    gate)
      o=$(take_decision "$NODE")
      if [[ -z $o ]]; then
        msg=$(subst "$(nf "$NODE" message)")
        o=$(wait_for "$NODE" gate "${msg:-Check the work so far and approve it, or request changes.}")
      fi
      follow "$NODE" "$o" ;;
    skill|command)
      log "step: $(title "$NODE")"
      o=$("step_$TYPE" "$NODE")
      follow "$NODE" "$o" ;;
    *) die "unknown step type $TYPE" ;;
  esac
done
