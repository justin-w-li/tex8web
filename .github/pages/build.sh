#!/usr/bin/env bash
# Builds a writer's PDF and page for GitHub Pages: the build step of
# .github/workflows/pages.yml, run in the writer's checkout. Tested by
# test/pages.mjs.
#
# Env: IMAGE (tex8web's image), SITE (an empty folder for the page),
# DOCUMENT, PDF, and OPTIONS (the workflow's inputs), PAGE_URL (the
# address Pages publishes at, when the page is published), CALLER_WORKFLOW
# (the caller's github.workflow_ref, for the messages), GITHUB_REPOSITORY,
# and RUNNER_TEMP. The checkout needs its history, without file contents, for
# the zip rule.
#
# DOCUMENT may name several documents, one per line. Their pages then go
# in folders that follow the repository's layout, and tex8web --site
# makes the site, with a root page that links to each.
#
# The source is the repository, or a zip at its top (below). Errors are
# printed as GitHub annotations, which the run's summary page shows.
set -euo pipefail
shopt -s nullglob

# (an annotation's text and properties, encoded as GitHub's workflow
# commands read them)
encode() { local s=${1//'%'/%25}; s=${s//$'\r'/%0D}; printf '%s' "${s//$'\n'/%0A}"; }
property() { local s; s=$(encode "$1"); s=${s//:/%3A}; printf '%s' "${s//,/%2C}"; }
fail() { echo "::error::$(encode "$1")"; exit 1; }
# (runs a command whose output a document controls with GitHub's workflow
# commands off, so that a line of the document's cannot add annotations or
# hide the next ones)
quiet() {
  local token status=0
  token=$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')
  echo "::stop-commands::$token"
  "$@" || status=$?
  echo "::$token::"
  return "$status"
}

# (the caller's workflow file, from github.workflow_ref)
workflow=${CALLER_WORKFLOW:-owner/repository/.github/workflows/publish.yml@}
workflow=${workflow#*/*/}
workflow=${workflow%%@*}
# (the paths in document, a line each, without spaces around them or ./)
mapfile -t paths < <(printf '%s\n' "${DOCUMENT:-}" | tr -d '\r' |
  sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//; s|^\./||' | grep -v '^$' || true)
DOCUMENT=${paths[0]:-}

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
# .tex file at its top or in its one folder. Of several such zips, the one
# committed last is used, so a renamed project needs no cleanup. The .tex
# files at the top of the repository are used instead when they were
# committed with that zip or after it, and the repository is used when
# document names a file in it)
project() {
  unzip -Z1 "./$1" 2>/dev/null | awk '
    !/^__MACOSX\// { names[++n] = $0; top = $0; sub(/\/.*/, "", top); tops[top] = 1; if ($0 != top) folders[top] = 1 }
    END {
      for (t in tops) count++
      for (t in folders) prefix = t "/"
      if (count != 1) prefix = ""
      for (i = 1; i <= n; i++) {
        rest = tolower(substr(names[i], length(prefix) + 1))
        if (substr(names[i], 1, length(prefix)) == prefix && rest ~ /^[^\/]+\.tex$/) found = 1
      }
      exit !found
    }'
}

zip=
if [ ${#paths[@]} -le 1 ] && { [ -z "$DOCUMENT" ] || [ ! -f "$DOCUMENT" ]; }; then
  last=-1
  tied=()
  for z in *.[zZ][iI][pP]; do
    project "$z" || continue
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
  tex=(*.tex)
  t=$(changed ':(glob)*.tex')
  if [ -n "$zip" ] && [ -z "${DOCUMENT:-}" ] && [ ${#tex[@]} -gt 0 ] && [ "${t:-0}" -ge "$last" ]; then
    zip=
  fi
  if [ -n "$zip" ] && [ ${#tied[@]} -gt 0 ]; then
    fail "Several zip files were committed at the same time: $zip ${tied[*]}. Delete all but the one to publish."
  fi
fi
src=$PWD
if [ -n "$zip" ]; then
  src=$RUNNER_TEMP/source
  rm -rf "$src"
  mkdir -p "$src"
  unzip -q "./$zip" -d "$src" || fail "$zip could not be unzipped."
  # (a link in a zip could point the container's mount, or the page, at
  # the runner's files)
  find "$src" -type l -delete
  rm -rf "$src/__MACOSX"
  # (the Finder names a file with an accented letter decomposed, as a
  # letter and a combining accent, and the zip keeps that name. A .tex file
  # typed in an editor names it composed, which macOS's file system treats
  # as the same name and Linux's does not)
  python3 -I -c '
import os, sys, unicodedata
for top, folders, files in os.walk(sys.argv[1], topdown=False):
    names = folders + files
    for name in names:
        new = unicodedata.normalize("NFC", name)
        if new != name and new not in names:
            os.rename(os.path.join(top, name), os.path.join(top, new))
' "$src"
  # (a zip of a folder, as the Finder and Overleaf make it, holds that
  # folder alone)
  entries=("$src"/* "$src"/.[!.]*)
  if [ ${#entries[@]} -eq 1 ] && [ -d "${entries[0]}" ]; then
    src=${entries[0]}
  fi
fi

# --- the document ---

source=${zip:-the repository}
if [ ${#paths[@]} -gt 1 ]; then
  # (each page in a folder that follows the repository's layout:
  # path/name.tex in path/name/, and path/main.tex in path/. Names are
  # compared without case, which macOS and Windows ignore, and a folder
  # inside another would hold that page's files)
  folders=()
  for document in "${paths[@]}"; do
    [ -f "$document" ] || fail "$document not found in the repository: set document in $workflow to your main .tex files, one per line."
    [[ $document == *.tex ]] || fail "$document is not a .tex file: set document in $workflow to your main .tex files, one per line."
    [[ $document =~ ^[A-Za-z0-9._/-]+$ ]] || fail "The path $document has a character other than a letter, a digit, -, _, ., or /, which the address of its page cannot hold. Rename the file or its folder."
    [[ $document != /* && /$document/ != *//* && /$document/ != */./* && /$document/ != */../* ]] || fail "The path $document has an empty folder name, ., or .., which the address of its page cannot hold. Write it from the top of the repository, as folder/name.tex."
    [ "$document" != index.tex ] || fail "index.tex at the top of the repository is the root page of the site, and not one of its documents: remove it from document in $workflow."
    folder=${document%.tex}
    [[ $folder != */main ]] || folder=${folder%/main}
    top=${folder%%/*}
    [[ ${top,,} != fonts && ${top,,} != tex8web-* ]] || fail "The pages of $document would be published in $folder/, and the site's top folder $top/ is for tex8web's files. Rename or move $document."
    for i in "${!folders[@]}"; do
      a=${folder,,} b=${folders[$i],,}
      if [ "$a" = "$b" ]; then
        fail "The pages of ${paths[$i]} and $document would both be published in $folder/. Rename or move one of them."
      elif [[ $a == "$b"/* || $b == "$a"/* ]]; then
        fail "The pages of ${paths[$i]} and $document would be published in ${folders[$i]}/ and $folder/, one inside the other. Rename or move one of them."
      fi
    done
    folders+=("$folder")
  done
else
  if [ -n "${DOCUMENT:-}" ]; then
    [ -f "$src/$DOCUMENT" ] || fail "$DOCUMENT not found in $source: set document in $workflow to your main .tex file."
    document=$DOCUMENT
  elif [ -f "$src/main.tex" ]; then
    document=main.tex
  else
    mapfile -t found < <(documents "$src")
    if [ ${#found[@]} -eq 1 ]; then
      document=${found[0]}
    else
      listed=$(cd "$src" && find . -maxdepth 3 -name '*.tex' -type f | sed 's|^\./||' | sort | while read -r f; do
        c=$(class "./$f"); [ -n "$c" ] && echo "$f"; done | paste -sd ' ' - || true)
      if [ ${#found[@]} -eq 0 ]; then
        fail "No main .tex file found at the top of $source.${listed:+ Files with \\documentclass: $listed.} Set document in $workflow to your main .tex file."
      fi
      fail "Several main .tex files at the top of $source: ${found[*]}. Set document in $workflow to the one to publish, or to several, one per line."
    fi
  fi
fi

# --- the PDF and the page ---

read -ra options <<< "${OPTIONS:-}"
nopdf=()
[ "${PDF:-true}" = true ] || nopdf=(--no-pdf)
out=$RUNNER_TEMP/tex8web.out
sandbox=(--rm --init --network none --cap-drop ALL --security-opt no-new-privileges --pids-limit 512 -u "$(id -u):$(id -g)")

# builds the PDF and the page of the document $1 into the folder $2, with
# the up link $3 and the page's address $4 when given. The address goes
# before the options, so that a --page-url of the writer's is used
publish() {
  local document=$1 target=$2 dir file name up=() url=()
  dir=$(dirname "$document")
  file=$(basename "$document")
  name=${file%.tex}
  [ -z "${3:-}" ] || up=(--up "$3")
  [ -z "${4:-}" ] || url=(--page-url "$4")
  # (a config given with -c is read from the document's folder)
  for i in "${!options[@]}"; do
    if [ "${options[$i]}" = -c ] && [[ ${options[$i + 1]:-} != /* ]] && [ ! -f "$src/$dir/${options[$i + 1]:-}" ]; then
      fail "The config ${options[$i + 1]:-} given with -c in options is not in $dir/, the folder of $document, where it is read from."
    fi
  done
  page() { docker run "${sandbox[@]}" -v "$src:/doc" -v "$target:/site" -w "/doc/$dir" "$IMAGE" tex8web "${nopdf[@]}" "${url[@]}" "${options[@]}" "${up[@]}" -d /site "$file" 2>&1 | tee "$out"; }
  if ! quiet page; then
    if grep -q '^tex8web: the PDF of ' "$out"; then
      log=$src/$dir/build/pdf/$name.log
      # (a link in the repository could point the log at the runner's files)
      case $(realpath "$log" 2>/dev/null) in "$(realpath "$src")"/*) ;; *) log= ;; esac
      [ -f "$log" ] || fail "The PDF build of $document failed before LaTeX ran: see the log of this step."
      if grep -q 'fontspec package requires either XeTeX' "$log"; then
        fail "$document loads fontspec, which needs XeLaTeX or LuaLaTeX, and tex8web builds with pdfLaTeX only. Supported documents, in tex8web's documentation, says how a document can build with both: https://github.com/justin-w-li/tex8web/blob/main/DOCUMENTATION.md#supported-documents"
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
    reason=$(grep -m1 -oE 'Package tex8web Error: .*|^tex8web: .*' "$out" || true)
    fail "tex8web could not build the page of $document${reason:+: ${reason#Package tex8web Error: }}. See the log of this step. If your document builds as a PDF, report the problem at https://github.com/justin-w-li/tex8web/issues with this log."
  fi
}

if [ ${#paths[@]} -gt 1 ]; then
  html=$RUNNER_TEMP/html
  rm -rf "$html"
  for i in "${!paths[@]}"; do
    echo "Building ${paths[$i]}"
    mkdir -p "$html/${folders[$i]}"
    up=index.html
    for _ in $(seq "$(tr -cd / <<< "${folders[$i]}/" | wc -c)"); do up=../$up; done
    publish "${paths[$i]}" "$html/${folders[$i]}" "$up" "${PAGE_URL:+${PAGE_URL%/}/${folders[$i]}/}"
  done
  echo "Building the site and its root page"
  site() {
    docker run "${sandbox[@]}" -v "$src:/doc" -v "$html:/html" -v "$SITE:/site" -w /doc \
      -e TEX8WEB_SITE_NAME="${GITHUB_REPOSITORY##*/}" -e TEX8WEB_SITE_PAGES="$(printf '%s\n' "${folders[@]}")" \
      "$IMAGE" tex8web --site -d /site /html
  }
  if ! quiet site; then
    [ ! -f "$src/index.tex" ] || fail "tex8web could not build the site's root page from index.tex, or make the site. See the log of this step."
    fail "tex8web could not make the site. See the log of this step, and report the problem at https://github.com/justin-w-li/tex8web/issues with this log."
  fi
else
  echo "Building $document${zip:+ from $zip}"
  publish "$document" "$SITE" "" "${PAGE_URL:-}"
fi
# (the upload follows links, which would publish the runner's files)
[ -z "$(find "$SITE" ! -type f ! -type d -print -quit)" ] || fail "The page's folder holds a link or a special file, which is not published."
