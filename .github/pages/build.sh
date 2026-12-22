#!/usr/bin/env bash
# Builds a writer's PDF and page for GitHub Pages: the build step of
# .github/workflows/pages.yml, run in the writer's checkout. Tested by
# test/pages.mjs.
#
# Env: IMAGE (tex8web's image), SITE (an empty folder for the page),
# DOCUMENT, PDF, and OPTIONS (the workflow's inputs), GITHUB_EVENT_PATH
# (the push, for the files it changed), and RUNNER_TEMP.
#
# The source is the repository, or, when DOCUMENT is empty and the
# repository's top folder holds a .zip, that zip: a project downloaded from
# Overleaf and uploaded as it is. Errors are printed as GitHub annotations,
# which the run's summary page shows.
set -euo pipefail
shopt -s nullglob nocaseglob

# (an annotation's text and properties, encoded as GitHub's workflow
# commands read them)
encode() { local s=${1//'%'/%25}; s=${s//$'\r'/%0D}; printf '%s' "${s//$'\n'/%0A}"; }
property() { local s; s=$(encode "$1"); s=${s//:/%3A}; printf '%s' "${s//,/%2C}"; }
fail() { echo "::error::$(encode "$1")"; exit 1; }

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

src=$PWD
zip=
zips=()
[ -n "${DOCUMENT:-}" ] || zips=(*.zip)
if [ ${#zips[@]} -gt 1 ]; then
  # (a renamed Overleaf project gives a second zip: the one this push
  # added or changed is the source)
  changed=$(jq -r '.commits[]? | (.added + .modified)[]' "${GITHUB_EVENT_PATH:-/dev/null}" 2>/dev/null || true)
  pushed=()
  for z in "${zips[@]}"; do
    grep -qxF -- "$z" <<< "$changed" && pushed+=("$z")
  done
  if [ ${#pushed[@]} -ne 1 ]; then
    fail "The repository holds several zip files: ${zips[*]}. Delete the ones you no longer publish, or set document in .github/workflows/publish.yml to build the repository's files."
  fi
  zips=("${pushed[@]}")
fi
if [ ${#zips[@]} -eq 1 ]; then
  zip=${zips[0]}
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
  [ -f "$src/$DOCUMENT" ] || fail "$DOCUMENT not found: set document in .github/workflows/publish.yml to your main .tex file."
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
      c=$(class "$f"); [ -n "$c" ] && printf '%s ' "$f"; done || true)
    if [ ${#found[@]} -eq 0 ]; then
      fail "No main .tex file found at the top of $where.${listed:+ Files with \\documentclass: $listed.} Set document in .github/workflows/publish.yml to your main .tex file."
    fi
    fail "Several main .tex files at the top of $where: ${found[*]}. Set document in .github/workflows/publish.yml to the one to publish."
  fi
fi
echo "Building $document${zip:+ from $zip}"

# --- the PDF and the page ---

dir=$(dirname "$document")
file=$(basename "$document")
name=${file%.tex}
read -ra options <<< "${OPTIONS:-}"
run() {
  docker run --rm --network none -u "$(id -u):$(id -g)" -v "$src:/doc" -v "$SITE:/site" -w "/doc/$dir" "$IMAGE" "$@"
}

pdf=()
if [ "${PDF:-true}" = true ]; then
  escape=()
  case " ${OPTIONS:-} " in *" --shell-escape "*) escape=(-shell-escape) ;; esac
  if ! run latexmk -pdf "${escape[@]}" -interaction=nonstopmode -halt-on-error -file-line-error -outdir=build/pdf "$file"; then
    log=$src/$dir/build/pdf/$name.log
    [ -f "$log" ] || fail "The PDF build of $document failed before LaTeX ran: see the log of this step."
    if grep -q 'requires either XeTeX or LuaTeX' "$log"; then
      fail "$document needs XeLaTeX or LuaLaTeX, as it loads fontspec, and tex8web builds with pdfLaTeX. On Overleaf, the compiler is in the project's settings. See https://github.com/justin-w-li/tex8web/blob/main/DOCUMENTATION.md#supported-documents"
    fi
    # (LaTeX's errors, with their file and line; a file of a zip is not in
    # the repository, so its place goes in the message)
    at=${dir#.}
    n=0
    while IFS= read -r line; do
      [[ $line =~ ^\./([^:]+):([0-9]+):\ (.*)$ ]] || continue
      path=${at:+$at/}${BASH_REMATCH[1]}
      if [ -n "$zip" ]; then
        echo "::error title=$(property "$zip")::$(encode "$path:${BASH_REMATCH[2]}: ${BASH_REMATCH[3]}")"
      else
        echo "::error file=$(property "$path"),line=${BASH_REMATCH[2]}::$(encode "${BASH_REMATCH[3]}")"
      fi
      n=$((n + 1))
    done < <(grep -E '^\./[^:]+:[0-9]+: ' "$log" | grep -v '==> Fatal error' | awk '!seen[$0]++' | head -10)
    [ $n -gt 0 ] || fail "The PDF build of $document failed: see LaTeX's output in the log of this step."
    exit 1
  fi
  pdf=(-p "build/pdf/$name.pdf")
fi
out=$RUNNER_TEMP/tex8web.out
if ! run tex8web "${pdf[@]}" "${options[@]}" -d /site "$file" 2>&1 | tee "$out"; then
  reason=$(grep -m1 -oE 'Package tex8web Error: .*|^tex8web: .*' "$out" || true)
  fail "tex8web could not build the page of $document${reason:+: ${reason#Package tex8web Error: }}. See the log of this step."
fi

# (Pages serves index.html at the site's address. tex8web names the page
# after the document until the output layout of branch output-layout)
if [ ! -f "$SITE/index.html" ]; then
  mv "$SITE/$name.html" "$SITE/index.html"
fi
