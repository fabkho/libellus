#!/usr/bin/env bash
# Builds the signed release (build-release.sh) and publishes it as a GitHub release with the APK
# and AAB attached (docs/ANDROID.md, "Installing and updating by hand"): the tag is
# `android-<version>-<code>`, e.g. `android-1.86.0-18600`, and Obtainium / the releases page offer
# the next shell to the phone.
#
#   android/scripts/release-apk.sh [--notes-file FILE] [--title TITLE] [--draft]
#
# The shell must already match version.txt: run android/scripts/regenerate.sh after a web release
# and commit/merge the regenerated android/ project first (the script refuses a stale shell).
# Needs the upload key and its Keychain passwords (build-release.sh), `gh` logged in for the repo,
# and the generated project at HEAD (the tag points at the current commit).
set -euo pipefail
cd "$(dirname "$0")/.."
ANDROID="$PWD"
ROOT="$(cd .. && pwd)"

NOTES=""
TITLE=""
DRAFT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --notes-file) NOTES="${2:?--notes-file needs a file}"; shift 2 ;;
    --title) TITLE="${2:?--title needs text}"; shift 2 ;;
    --draft) DRAFT=1; shift ;;
    *) echo "usage: android/scripts/release-apk.sh [--notes-file FILE] [--title TITLE] [--draft]" >&2; exit 2 ;;
  esac
done

VERSION="$(tr -d '[:space:]' < "$ROOT/version.txt")"
MANIFEST_VERSION="$(node -p 'require("./twa-manifest.json").appVersion')"
CODE="$(node -p 'require("./twa-manifest.json").appVersionCode')"
if [ "$MANIFEST_VERSION" != "$VERSION" ]; then
  echo "android/twa-manifest.json is $MANIFEST_VERSION ($CODE) but version.txt is $VERSION: run android/scripts/regenerate.sh, commit and merge the shell first." >&2
  exit 1
fi
if [ "$(shasum -a 1 twa-manifest.json | cut -d' ' -f1)" != "$(cat manifest-checksum.txt)" ]; then
  echo "twa-manifest.json changed since the project was generated: run android/scripts/regenerate.sh, commit and merge the shell first." >&2
  exit 1
fi

OUT="${BETTERREADS_RELEASE_DIR:-/tmp/betterreads-android-release}"
"$ANDROID/scripts/build-release.sh" "$OUT"
APK="$OUT/betterreads-$VERSION-$CODE.apk"
AAB="$OUT/betterreads-$VERSION-$CODE.aab"
[ -f "$APK" ] && [ -f "$AAB" ] || { echo "Missing $APK or $AAB after build-release.sh." >&2; exit 1; }

TAG="android-$VERSION-$CODE"
TITLE="${TITLE:-BetterReads Android APK $VERSION ($CODE)}"
TARGET="${BETTERREADS_RELEASE_TARGET:-$(git -C "$ROOT" rev-parse HEAD)}"
REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner)"
APK_SHA="$(shasum -a 256 "$APK" | cut -d' ' -f1)"
AAB_SHA="$(shasum -a 256 "$AAB" | cut -d' ' -f1)"
APK_SIZE="$(wc -c < "$APK" | tr -d ' ')"
AAB_SIZE="$(wc -c < "$AAB" | tr -d ' ')"

CLEANUP=""
if [ -z "$NOTES" ]; then
  NOTES="$(mktemp)"
  CLEANUP="$NOTES"
  cat > "$NOTES" <<EOF
Signed Android build for Libellus **$VERSION** (\`de.betterreads.app\`, version **$VERSION**, versionCode **$CODE**), signed with the BetterReads upload key (matches \`assetlinks.json\`). Installs in place over older upload-key builds.

The web app updates from betterreads.de as usual; this APK carries the shell for this version. See \`docs/ANDROID.md\` for what the shell adds.

**Install**
- Update over the installed app (\`adb install -r\`, or open the APK on the phone), or let Obtainium offer it. After installing, swipe BetterReads from Recents / close Chrome once so Chrome picks up the new shell.

**Assets**
- **APK:** \`betterreads-$VERSION-$CODE.apk\`, $APK_SIZE bytes, SHA-256 \`$APK_SHA\`.
- **AAB:** \`betterreads-$VERSION-$CODE.aab\`, $AAB_SIZE bytes, SHA-256 \`$AAB_SHA\` (for Play; not uploaded automatically).
EOF
fi
trap '[ -n "$CLEANUP" ] && rm -f "$CLEANUP"' EXIT

ARGS=(--repo "$REPO" --notes-file "$NOTES" --title "$TITLE")
[ "$DRAFT" -eq 1 ] && ARGS+=(--draft)
if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  echo "Release $TAG exists: uploading the assets (clobber)."
  gh release upload "$TAG" "$APK" "$AAB" --repo "$REPO" --clobber
else
  if git -C "$ROOT" ls-remote --exit-code --tags origin "refs/tags/$TAG" >/dev/null 2>&1; then
    gh release create "$TAG" "${ARGS[@]}" "$APK" "$AAB"
  else
    gh release create "$TAG" "${ARGS[@]}" --target "$TARGET" "$APK" "$AAB"
  fi
fi
echo "Published $(gh release view "$TAG" --repo "$REPO" --json url -q .url)"
