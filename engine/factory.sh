#!/usr/bin/env bash
# factory.sh: the sgb-orchestrator engine. Runs one task through its workflow.
# Normally started by `sgb run <task>`.
#
#   SGB_HOME=<package dir> engine/factory.sh sgb-orchestrator/tasks/<user>/<task> [--no-wait]
#
# The workflow is sgb-orchestrator/workflows/<name>.json, where <name> is `workflow:` in the
# task's spec.md frontmatter (default "default"; without a repo file, the package's
# templates/workflows/default.json). See engine/workflow.js for the format.
#
# The script owns every decision: it runs a step, reads the step's outcome, and follows the
# arrow for that outcome. Each Claude step is its own `claude -p` process. "builder" steps
# resume one shared session; "fresh" steps and reviewers always start clean.
#
# At a gate, or when an outcome has no arrow, the run waits for a person (sgb approve /
# sgb changes, or the gate node in the dashboard) and then carries on. With --no-wait it
# exits 10 instead, and the next `sgb run` resumes there.
#
# Exit codes: 0 done, 10 waiting on a person (--no-wait), 1 error.
# Requires: bash 4+, git, jq, claude.
set -euo pipefail
shopt -s nullglob

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SPEC=${1:?usage: factory.sh sgb-orchestrator/tasks/<user>/<task> [--no-wait]}
SPEC=${SPEC%/}
NO_WAIT=$([[ ${2:-} == --no-wait ]] && echo 1 || true)
POLL=${SGB_GATE_POLL:-2}
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"

FACTORY="$ROOT/sgb-orchestrator"
CFG="$FACTORY/config.json"
SCHEMAS="$HERE/schemas"
STATE="$SPEC/state.json"
RUNS="$SPEC/runs"
LOG="$SPEC/factory.log"
SLUG=$(basename "$SPEC")
DECISION="$RUNS/decision.json"
mkdir -p "$RUNS" "$SPEC/reviews" "$SPEC/logs"

# ── helpers ──────────────────────────────────────────────────────────────────
cfg()     { jq -r "$1" "$CFG"; }
st()      { jq -r "$@" "$STATE"; }
set_st()  { local t; t=$(mktemp); jq "$@" "$STATE" > "$t" && mv "$t" "$STATE"; }
log()     { printf '%s %s\n' "$(date '+%F %T')" "$*" | tee -a "$LOG" >&2; }
die()     { log "ERROR: $*"; exit 1; }
has_err() { jq -e 'has("error")' >/dev/null; }   # reads JSON on stdin

# fm FILE KEY: read one key from a markdown file's frontmatter
fm() {
  [[ -f $1 ]] || return 0
  awk -v k="$2" 'NR==1 && $0!="---" {exit} NR>1 && $0=="---" {exit}
    NR>1 && index($0, k":")==1 { sub("^" k ":[ \t]*", ""); print; exit }' "$1"
}

# set_fm FILE KEY VALUE: set one frontmatter key (the gate reset after "changes")
set_fm() {
  local t; t=$(mktemp)
  awk -v k="$2" -v v="$3" 'NR==1 && $0=="---" {infm=1; print; next}
    infm && $0=="---" { if (!done) print k ": " v; infm=0; print; next }
    infm && index($0, k":")==1 { print k ": " v; done=1; next } { print }' "$1" > "$t" && mv "$t" "$1"
}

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

checkpoint() {   # commit everything and move review_base to the new HEAD
  git add -A
  git commit -q --allow-empty -m "factory($SLUG): $1"
  set_st --arg s "$(git rev-parse HEAD)" '.review_base=$s'
}

bundle_skill() { jq -r --arg b "$1" '.bundles[$b].skill // ("review-" + $b)' "$CFG"; }

# collect SOURCE < JSON: append the reply's suggestions to suggestions.md, skipping exact duplicates
SUGG="$SPEC/suggestions.md"
collect() {
  local j line; j=$(cat)
  jq -e '(.suggestions // []) | length > 0' <<<"$j" >/dev/null 2>&1 || return 0
  [[ -f $SUGG ]] || printf -- '---\nstatus: collecting\n---\n\n# Suggestions\n\n' > "$SUGG"
  while IFS= read -r line; do
    grep -qF -- "$line" "$SUGG" || printf '%s <!-- %s -->\n' "$line" "$1" >> "$SUGG"
  done < <(jq -r '.suggestions[] | "- [ ] Suggestion of addition to \(.target) - \"\(.text)\""' <<<"$j")
}

# ── config and workflow ──────────────────────────────────────────────────────
MAIN=$(cfg '.main_branch // "main"')
TEST_CMD=$(cfg '.test_command // "true"')
BUILDER_TOOLS=$(cfg '.tools.builder | join(",")')
REVIEWER_TOOLS=$(cfg '.tools.reviewer | join(",")')
RUN_BUDGET=$(cfg '.limits.max_cost_per_run_usd // 10')
EXCLUDE=":(exclude)$SPEC"
DIFF_ARGS="-- . '$EXCLUDE'"   # as text, for prompts

[[ $(git branch --show-current) != "$MAIN" ]] || die "refusing to run on $MAIN; use a feature branch or worktree"
[[ -f $SPEC/spec.md ]] || die "$SPEC/spec.md not found"
[[ -f $SPEC/tasks.md ]] || die "$SPEC/tasks.md not found (create tasks with \`sgb new <task>\`)"

if [[ -f $STATE ]]; then
  WF_NAME=$(st '.workflow // "default"')
else
  WF_NAME=$(fm "$SPEC/spec.md" workflow); WF_NAME=${WF_NAME:-default}
fi
WF="$FACTORY/workflows/$WF_NAME.json"
if [[ ! -f $WF ]]; then
  [[ $WF_NAME == default ]] || die "workflow \"$WF_NAME\" not found ($WF)"
  WF="$HERE/../templates/workflows/default.json"
fi
jq -e '.nodes and .edges and .start' "$WF" >/dev/null || die "$WF isn't a valid workflow"

# nf NODE FIELD: one field of a step, or empty
nf() { jq -r --arg id "$1" --arg k "$2" '(.nodes[] | select(.id == $id) | .[$k]) // empty | if type == "array" then join(" ") else tostring end' "$WF"; }
title() { local t; t=$(nf "$1" title); printf '%s' "${t:-$1}"; }

if [[ ! -f $STATE ]]; then
  h=$(git rev-parse HEAD)
  jq -n --arg h "$h" --arg wf "$WF_NAME" --arg start "$(jq -r .start "$WF")" \
    '{workflow:$wf, node:$start, waiting_on:null, waiting_kind:null, waiting_outcome:null, base_sha:$h, review_base:$h,
      builder_session:null, last_bundles:[], counts:{}, cycle:0, last_log:null, last_review:null, flags:{}}' > "$STATE"
fi

# subst TEXT: fill in {task} {spec} {tasks} {last_log} {last_review} {test_command}
subst() {
  local s=$1
  s=${s//"{task}"/$SPEC}
  s=${s//"{spec}"/$SPEC/spec.md}
  s=${s//"{tasks}"/$SPEC/tasks.md}
  s=${s//"{last_log}"/$(st '.last_log // "the latest log in logs/"')}
  s=${s//"{last_review}"/$(st '.last_review // "the latest folder in reviews/"')}
  s=${s//"{test_command}"/$TEST_CMD}
  printf '%s' "$s"
}

# ── claude runner ────────────────────────────────────────────────────────────
# ask ROLE LABEL SCHEMA PROMPT [MODEL]: prints the validated structured reply as JSON
#   builder  : resumes the builder session; may edit
#   writer   : fresh; may edit
#   reviewer : fresh; read-only (reviewers, adjudicator, router)
ask() {
  local role=$1 label=$2 schema=$3 prompt=$4 m=${5:-} resume="" f sid
  local flags=(--output-format json --json-schema "$(cat "$SCHEMAS/$schema.json")"
               --max-budget-usd "$RUN_BUDGET" --permission-mode dontAsk)
  case $role in
    builder)  flags+=(--allowedTools "$BUILDER_TOOLS"); m=${m:-$(model "$label" builder)}
              resume=$(st '.builder_session // empty') ;;
    writer)   flags+=(--allowedTools "$BUILDER_TOOLS"); m=${m:-$(model "$label" writer)} ;;
    reviewer) flags+=(--allowedTools "$REVIEWER_TOOLS" --disallowedTools "Edit,Write,NotebookEdit")
              m=${m:-$(model "$label" reviewer)} ;;
    *) die "unknown role $role" ;;
  esac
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
SUGGEST="Apply the Suggestions rules in CLAUDE.md. If they yield a general rule, put it in the suggestions field; otherwise leave it empty."
CORRECTIONS="Treat tasks a person added and resolved disputes as corrections."

p_route() { cat <<EOF
$FRESH
Changed files: run \`git diff --cached --name-only $1 $DIFF_ARGS\`; read the diff where needed.
Available review bundles:
$(jq -r '.bundles | to_entries[] | "- \(.key): \(.value.description // "")"' "$CFG")
Already selected: $2.
Add a bundle only if its scope clearly applies and the path rules missed it (for example a utility that now
handles personal data). Don't add bundles speculatively.
EOF
}

p_review() { cat <<EOF
$FRESH
Use the $(bundle_skill "$1") skill.
Change set: \`git diff --cached $2 $DIFF_ARGS\` (the staged changes). Spec: $SPEC/spec.md.
Architecture, if present: $SPEC/architecture.md. Read surrounding code as needed.
For a large change set, split the review across subagents. Don't edit files.
Report only real problems in this skill's scope. Set bundle to "$1". Prefix finding ids with "$1-" and
cite the skill's check ID in "rule" when one applies.
For findings the skill and CLAUDE.md don't already cover: $SUGGEST
EOF
}

p_adjudicate() { cat <<EOF
$FRESH
Use the adjudicate skill. Independent reviewers produced these findings files: $1.
Change set: \`git diff --cached $2 $DIFF_ARGS\`. Spec: $SPEC/spec.md.
Verify each finding against the actual code. Merge duplicates (record merged ids). Reject false
positives, findings out of a reviewer's scope, and style preferences no rule backs. Escalate only what needs a
person's decision: spec ambiguity, a product trade-off, or a risk the code can't settle.
Reviewers may include suggestions. Keep only those that meet the Suggestions rules in CLAUDE.md and that
aren't already covered by CLAUDE.md or the target skill, merge duplicates, and return them in suggestions.
EOF
}

p_fix() { cat <<EOF
Independent reviewers found issues and an adjudicator verified them: $1 (the "confirmed" list).
Fix every confirmed finding with severity blocker, major or minor. Fix nits only if trivial.
If you believe a finding is wrong, don't fix it; list it under disputed with your reason. Don't commit.
If a finding reveals a rule you'd have needed to get it right first time: $SUGGEST
EOF
}

p_skill() {   # NODE
  local skill prompt session ro
  skill=$(nf "$1" skill); prompt=$(subst "$(nf "$1" prompt)"); session=$(nf "$1" session); ro=$(nf "$1" readOnly)
  [[ $session == fresh || $ro == true ]] && printf '%s\n' "$FRESH"
  [[ -n $skill ]] && printf 'Use the %s skill.\n' "$skill"
  printf 'Task folder: %s (spec.md, tasks.md and the other files there).\n' "$SPEC"
  [[ -n $prompt ]] && printf '%s\n' "$prompt"
  [[ $ro == true ]] && printf "Don't edit files.\n"
  printf "If you're blocked by something only a person can resolve, stop and report status blocked, with the reason in notes.\n"
  printf '%s For each correction, %s\n' "$CORRECTIONS" "$SUGGEST"
}

# ── routing (review bundles) ─────────────────────────────────────────────────
route() {   # prints the bundles for the staged change set since review_base, one per line
  local base files fl out=() b pat f
  base=$(st .review_base)
  files=$(git diff --cached --name-only "$base" -- . "$EXCLUDE")
  [[ -n $files ]] || return 0
  fl=$(st '.flags // {}')

  for b in $(jq -r '.bundles | keys[]' "$CFG"); do
    if jq -e --arg b "$b" --argjson fl "$fl" \
        '.bundles[$b] | (.always // false) or ([.when_flags[]? | $fl[.] == true] | any)' \
        "$CFG" >/dev/null; then
      out+=("$b"); continue
    fi
    while read -r pat; do
      [[ -n $pat ]] || continue
      while read -r f; do
        # shellcheck disable=SC2053  # $pat is intentionally a glob
        if [[ $f == $pat ]]; then out+=("$b"); continue 3; fi
      done <<<"$files"
    done < <(jq -r --arg b "$b" '.bundles[$b].paths[]?' "$CFG")
  done

  if [[ $(cfg '.router.model_assist // false') == true ]]; then
    local j; j=$(ask reviewer router route "$(p_route "$base" "${out[*]}")")
    has_err <<<"$j" || mapfile -t -O "${#out[@]}" out < <(jq -r '.add[]?' <<<"$j")
  fi
  printf '%s\n' "${out[@]}" | sort -u | grep -Fxf <(jq -r '.bundles | keys[]' "$CFG") || true
}

# ── steps ────────────────────────────────────────────────────────────────────
# Each prints its outcome (pass | fail) on stdout; everything else goes to the log.

step_skill() {   # NODE
  local role=builder j m
  [[ $(nf "$1" session) == fresh ]] && role=writer
  [[ $(nf "$1" readOnly) == true ]] && role=reviewer
  m=$(nf "$1" model)
  j=$(ask "$role" "$1" done "$(p_skill "$1")" "$m")
  if has_err <<<"$j"; then log "$(title "$1") failed: $j"; echo fail; return; fi
  collect "$1" <<<"$j"
  if [[ $(jq -r .status <<<"$j") == complete ]]; then echo pass; return; fi
  log "$(title "$1") blocked: $(jq -r .notes <<<"$j")"
  echo fail
}

step_command() {   # NODE
  local cmd out n
  cmd=$(subst "$(nf "$1" run)")
  n=$(( $(st --arg k "run:$1" '.counts[$k] // 0') + 1 ))
  set_st --arg k "run:$1" --argjson n "$n" '.counts[$k] = $n'
  out="$SPEC/logs/$1-$n.log"
  set_st --arg l "$out" '.last_log=$l'
  if bash -c "$cmd" > "$out" 2>&1; then log "$(title "$1"): passed ($out)"; echo pass
  else log "$(title "$1"): failed ($out)"; echo fail; fi
}

step_review() {   # NODE: route, parallel reviewers, adjudicate, fix, re-review flagged, up to N rounds
  local node=$1 base bundles round dir b f v fx must list rounds
  rounds=$(nf "$node" rounds); rounds=${rounds:-3}
  base=$(st .review_base)
  git add -A
  bundles=$(nf "$node" bundles)
  if [[ -z $bundles || $bundles == auto ]]; then bundles=$(route | tr '\n' ' '); fi
  [[ -n ${bundles// /} ]] || { log "nothing to review"; echo pass; return; }
  set_st --arg b "$bundles" '.last_bundles = ($b | split(" ") | map(select(. != "")))'
  set_st '.cycle += 1'

  for (( round=1; round<=rounds; round++ )); do
    dir="$SPEC/reviews/$(date +%m%d-%H%M%S)-c$(st .cycle)-r$round"; mkdir -p "$dir"
    set_st --arg d "$dir" '.last_review=$d'
    git add -A
    log "review round $round: $bundles"
    for b in $bundles; do
      ask reviewer "review-$b" findings "$(p_review "$b" "$base")" > "$dir/$b.json" &
    done
    wait
    list=""
    for b in $bundles; do
      f="$dir/$b.json"
      has_err < "$f" && { log "reviewer failed: $f"; echo fail; return; }
      list+="$f "
    done

    v="$dir/verdict.json"
    ask reviewer adjudicate verdict "$(p_adjudicate "$list" "$base")" > "$v"
    has_err < "$v" && { log "adjudicator failed: $v"; echo fail; return; }
    collect "review $(st .cycle).$round" < "$v"
    jq -e '.escalate | length > 0' "$v" >/dev/null && { log "escalations: $v"; echo fail; return; }
    jq -e '.confirmed | length == 0' "$v" >/dev/null && { log "review clean"; echo pass; return; }

    must=$(jq '[.confirmed[] | select(.severity=="blocker" or .severity=="major")] | length' "$v")
    fx=$(ask builder fix fix "$(p_fix "$v")"); echo "$fx" > "$dir/fix.json"
    has_err <<<"$fx" && { log "fix run failed: $dir/fix.json"; echo fail; return; }
    collect "fix $(st .cycle).$round" <<<"$fx"
    jq -e '.disputed | length > 0' <<<"$fx" >/dev/null && { log "builder disputed findings: $dir/fix.json"; echo fail; return; }
    (( must == 0 )) && { log "only minor findings, fixed"; echo pass; return; }

    # re-review only the bundles with blocker or major findings
    bundles=$(jq -r '[.confirmed[] | select(.severity=="blocker" or .severity=="major") | .bundle] | unique | join(" ")' "$v")
    [[ -n $bundles ]] || bundles="core"
  done
  log "review round cap ($rounds) reached"; echo fail
}

gate_outcome() {   # NODE: approved | changes | (nothing: undecided)
  local file key v
  file="$SPEC/$(nf "$1" file)"; key=$(nf "$1" key)
  v=$(fm "$file" "$key")
  if [[ -n $v && $v == "$(nf "$1" approve)" ]]; then echo approved
  elif [[ -n $v && $v == "$(nf "$1" changes)" ]]; then echo changes
  fi
  return 0
}

# ── waiting for a person ─────────────────────────────────────────────────────
# wait_for NODE KIND REASON: KIND is gate (decided in the gate's file) or stuck (decided in
# runs/decision.json by sgb approve → "pass" or sgb changes → "retry"). Prints the decision.
wait_for() {
  local node=$1 kind=$2 reason=$3 o=""
  if [[ $(st '.waiting_on // empty') != "$reason" ]]; then
    set_st --arg r "$reason" --arg k "$kind" '.waiting_on=$r | .waiting_kind=$k'
    log "WAITING: $reason"
  fi
  [[ -z $NO_WAIT ]] || exit 10
  printf '\n⏸  Waiting on you at "%s": %s\n   Decide with: sgb approve %s  or  sgb changes %s "<note>"  (or click the step in the dashboard).\n   Ctrl-C stops waiting; sgb run %s picks up here.\n\n' \
    "$(title "$node")" "$reason" "$SLUG" "$SLUG" "$SLUG" >&2
  while :; do
    if [[ $kind == gate ]]; then
      o=$(gate_outcome "$node")
    elif [[ -f $DECISION ]]; then
      o=$(jq -r '.outcome // empty' "$DECISION" 2>/dev/null || true)
      rm -f "$DECISION"
    fi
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
  # a gate sent back with "changes" is reset, so the run waits there again next time
  if [[ $(nf "$node" type) == gate && $o == changes ]]; then set_fm "$SPEC/$(nf "$node" file)" "$(nf "$node" key)" pending; fi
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

  case $TYPE in
    end)
      set_st '.waiting_on=null'
      log "Done. Total cost \$$(spent). Branch $(git branch --show-current) is ready for a PR."
      exit 0 ;;
    gate)
      o=$(gate_outcome "$NODE")
      if [[ -z $o ]]; then
        msg=$(subst "$(nf "$NODE" message)")
        o=$(wait_for "$NODE" gate "${msg:-Review $SPEC/$(nf "$NODE" file) and approve it.}")
      fi
      follow "$NODE" "$o" ;;
    skill|command|review)
      log "step: $(title "$NODE")"
      o=$("step_$TYPE" "$NODE")
      if [[ $o == pass && $(nf "$NODE" commit) == true ]]; then checkpoint "$NODE"; fi
      follow "$NODE" "$o" ;;
    *) die "unknown step type $TYPE" ;;
  esac
done
