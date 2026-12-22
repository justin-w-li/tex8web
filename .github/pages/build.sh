#!/usr/bin/env bash
# Builds a writer's PDF and page for GitHub Pages: the build step of
# .github/workflows/pages.yml, run in the writer's checkout. Tested by
# test/pages.mjs.
#
# Env: IMAGE (tex8web's image), SITE (an empty folder for the page),
# DOCUMENT, PDF, and OPTIONS (the workflow's inputs), CALLER_WORKFLOW (the
# caller's github.workflow_ref, for the messages), and RUNNER_TEMP. The
# checkout needs its history, without file contents, for the zip rule.
#
# The source is the repository, or a zip at its top (below). Errors are printed as GitHub annotations,
# which the run's summary page shows.
set -euo pipefail
shopt -s nullglob nocaseglob

# (an annotation's text and properties, encoded as GitHub's workflow
# commands read them)
encode() { local s=${1//'%'/%25}; s=${s//$'\r'/%0D}; printf '%s' "${s//$'\n'/%0A}"; }
property() { local s; s=$(encode "$1"); s=${s//:/%3A}; printf '%s' "${s//,/%2C}"; }
fail() { echo "::error::$(encode "$1")"; exit 1; }

# (the caller's workflow file, from github.workflow_ref)
workflow=${CALLER_WORKFLOW:-owner/repository/.github/workflows/publish.yml@}
workflow=${workflow#*/*/}
workflow=${workflow%%@*}
DOCUMENT=${DOCUMENT#./}

# the class of a .tex file's first uncommented \documentclass, "?" when the
# class is on a later line, and nothing for a file with no \documentclass
class() {
  local line
  line=$(sed -E 's/(^|[^\\])%.*/\1/' "$1" | grep -m1 '\\documentclass' || true)
  [ -n "$line" ] || return 0
  if [[ $line =~ \\documentclass[[:space:]]*(\[[^]]*\])?[[:space:]]*\{([^}]*)\} ]]; then
    echo "${BASH_REMATCH[2]}"
  else
    echo '?'
  fi
}

documents() {
  local file c
  for file in "$1"/*.tex; do
    c=$(class "$file")
    case $c in '' | standalone | subfiles) ;; *) echo "${file##*/}" ;; esac
  done
}

# --- the source folder ---

# the time of the last commit that changed the given paths, empty for none
changed() { git log -1 --format=%ct -- "$@" 2>/dev/null || true; }

# (a project downloaded from Overleaf and uploaded as it is: a zip with a
# .tex file at its top or in its one folder. When several such zips, or
# such a zip and the .tex files at the top, are in the repository, the one
# changed last is built, so a renamed project or a return to the .tex
# files needs no cleanup)
src=$PWD
zip=
if [ -z "${DOCUMENT:-}" ]; then
  last=-1
  tied=()
  for z in *.zip; do
    unzip -Z1 "$z" 2>/dev/null | grep -v '^__MACOSX/' | grep -qiE '^([^/]+/)?[^/]+\.tex$' || continue
    t=$(changed "$z")
    t=${t:-0}
    if [ "$t" -gt "$last" ]; then
      zip=$z
      last=$t
      tied=()
    elif [ "$t" -eq "$last" ]; then
      tied+=("$z")
    fi
  done
  if [ -n "$zip" ]; then
    [ ${#tied[@]} -eq 0 ] || fail "Several zip files were changed in the same commit: $zip ${tied[*]}. Delete the ones you do not publish, or set document in $workflow."
    t=$(changed ':(glob)*.tex')
    [ "${t:-0}" -le "$last" ] || zip=
  fi
fi
if [ -n "$zip" ]; then
  src=$RUNNER_TEMP/source
  rm -rf "$src"
  mkdir -p "$src"
  unzip -q "$zip" -d "$src" || fail "$zip could not be unzipped."
  rm -rf "$src/__MACOSX"
  # (a zip of a folder, as the Finder makes it, holds that folder alone)
  entries=("$src"/* "$src"/.[!.]*)
  if [ ${#entries[@]} -eq 1 ] && [ -d "${entries[0]}" ]; then
    src=${entries[0]}
  fi
fi

# --- the document ---

if [ -n "${DOCUMENT:-}" ]; then
  [ -f "$src/$DOCUMENT" ] || fail "$DOCUMENT not found: set document in $workflow to your main .tex file."
  document=$DOCUMENT
elif [ -f "$src/main.tex" ]; then
  document=main.tex
else
  mapfile -t found < <(documents "$src")
  if [ ${#found[@]} -eq 1 ]; then
    document=${found[0]}
  else
    where=${zip:-the repository}
    listed=$(cd "$src" && find . -maxdepth 3 -name '*.tex' -type f | sed 's|^\./||' | sort | while read -r f; do
      c=$(class "$f"); [ -n "$c" ] && echo "$f"; done | paste -sd ' ' - || true)
    if [ ${#found[@]} -eq 0 ]; then
      fail "No main .tex file found at the top of $where.${listed:+ Files with \\documentclass: $listed.} Set document in $workflow to your main .tex file."
    fi
    fail "Several main .tex files at the top of $where: ${found[*]}. Set document in $workflow to the one to publish."
  fi
fi
echo "Building $document${zip:+ from $zip}"

# --- the PDF and the page ---

dir=$(dirname "$document")
file=$(basename "$document")
name=${file%.tex}
read -ra options <<< "${OPTIONS:-}"
container=(--rm --network none -u "$(id -u):$(id -g)" -v "$src:/doc" -v "$SITE:/site" -w "/doc/$dir")

pdf=()
if [ "${PDF:-true}" = true ]; then
  escape=()
  case " ${OPTIONS:-} " in *" --shell-escape "*) escape=(-shell-escape) ;; esac
  # (log lines unbroken, so that a long path keeps its line number)
  if ! docker run "${container[@]}" -e max_print_line=10000 "$IMAGE" latexmk -pdf "${escape[@]}" -interaction=nonstopmode -halt-on-error -file-line-error -outdir=build/pdf "$file"; then
    log=$src/$dir/build/pdf/$name.log
    [ -f "$log" ] || fail "The PDF build of $document failed before LaTeX ran: see the log of this step."
    if grep -q 'fontspec package requires either XeTeX' "$log"; then
      fail "$document needs XeLaTeX or LuaLaTeX, as it loads fontspec, and tex8web builds with pdfLaTeX. On Overleaf, the compiler is in the project's settings. See https://github.com/justin-w-li/tex8web/blob/main/DOCUMENTATION.md#supported-documents"
    fi
    # (LaTeX's errors, with their file and line. A file of a zip, or of
    # TeX Live, which LaTeX names by its absolute path, is not in the
    # repository, so its place goes in the message)
    at=${dir#.}
    command=::error::
    [ -z "$zip" ] || command="::error title=$(property "$zip")::"
    n=0
    while IFS= read -r line; do
      [[ $line =~ ^([^:]+):([0-9]+):\ (.*)$ ]] || continue
      where=${BASH_REMATCH[1]}
      if [[ $where == ./* ]]; then
        where=${at:+$at/}${where#./}
      else
        where=${where##*/}
      fi
      if [ -z "$zip" ] && [[ ${BASH_REMATCH[1]} == ./* ]]; then
        echo "::error file=$(property "$where"),line=${BASH_REMATCH[2]}::$(encode "${BASH_REMATCH[3]}")"
      else
        echo "$command$(encode "$where:${BASH_REMATCH[2]}: ${BASH_REMATCH[3]}")"
      fi
      n=$((n + 1))
    done < <(grep -E '^\.?/[^:]+:[0-9]+: ' "$log" | grep -v '==> Fatal error' | awk '!seen[$0]++' | head -10)
    [ $n -gt 0 ] || fail "The PDF build of $document failed: see LaTeX's output in the log of this step."
    exit 1
  fi
  pdf=(-p "build/pdf/$name.pdf")
fi
out=$RUNNER_TEMP/tex8web.out
if ! docker run "${container[@]}" "$IMAGE" tex8web "${pdf[@]}" "${options[@]}" -d /site "$file" 2>&1 | tee "$out"; then
  reason=$(grep -m1 -oE 'Package tex8web Error: .*|^tex8web: .*' "$out" || true)
  fail "tex8web could not build the page of $document${reason:+: ${reason#Package tex8web Error: }}. See the log of this step."
fi

# (Pages serves index.html at the site's address)
if [ ! -f "$SITE/index.html" ]; then
  mv "$SITE/$name.html" "$SITE/index.html"
fi
