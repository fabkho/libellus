# The Android app (Trusted Web Activity, sideloaded APK; Google Play testing)

BetterReads on Android is a **Trusted Web Activity** (TWA, issue #90): a small Android app,
`de.betterreads.app`, that opens https://betterreads.de in Chrome full screen, without Chrome's
address bar. It is the same web app from the same deploy: a change to the website reaches the
Android app the moment Cloudflare Pages has it, with no app update. Only what the shell itself
carries (name, icons, colours, splash, shortcuts, share target, package, version) needs a new build.

Today it is installed **by hand** (an APK from the owner's Mac) or from Google Play testing. The Play
Console is set up (checked 27 Dec 2026): the app *BetterReads* (`de.betterreads.app`) is published to
internal testing and closed testing (Alpha) with `16802 (1.68.2)`, and the store listing and App content
are approved. Production is not available yet. The Play side (issue #90) below records the tracks, the
listing texts, the App content and Data safety answers, and the images in `docs/play/`. iOS stays a PWA.
The package id is `de.betterreads.app` on Play: an id, once on Play, is for good.

What the shell adds over the PWA installed from Chrome:

- **A real icon.** An adaptive icon (the night room, the mark) with a **monochrome layer**, so
  Android 13+'s themed icons work (Chrome's WebAPK ignores the manifest's `monochrome`, Chromium
  40277264), and no Chrome badge in the corner. The mark is sized to the launcher's 72 dp visible
  tile (the central part of the 108 dp layers), not the full canvas: about two-thirds of the tile
  wide, with 12 dp of padding each side.
- **A native splash**: the mark's animation on the night room, drawn by the system (Android 12+).
  A web page cannot do that. What it can and cannot do is below.
- Links to `betterreads.de` open in the app; BetterReads is in Android's share sheet and is an
  **Open with** choice for EPUB files; the three shortcuts are on a long press; the app survives
  clearing Chrome's data.

What it is **not**: not a second codebase (no WebView, no native screens), not offline by itself (the
service worker and storage are Chrome's, as for the PWA), not on a public store yet (internal and closed
testing only), not for iOS. It needs
Chrome (or another TWA-capable browser) on the phone. It does not update itself: a new shell is a new
APK on GitHub Releases (Obtainium can offer it to the phone); the web app updates as ever.

Chrome gives the app the full screen only if the site vouches for it: `web/public/.well-known/assetlinks.json`
(Digital Asset Links) has to list the SHA-256 fingerprint of the key the installed APK is signed with.
Without a match the app still opens, but as a Custom Tab with the address bar on top. This is the one
thing that needs a deploy ([Digital Asset Links](#digital-asset-links)).

## What is where

| | |
| --- | --- |
| `android/origin.txt` | **The one place the app's address lives** (`https://betterreads.de`). |
| `android/scripts/twa-manifest.mjs` | Writes `twa-manifest.json` (Bubblewrap's input) from `origin.txt`: package, names, colours, shortcuts, share target, version. The shell's choices are here. |
| `android/twa-manifest.json`, `android/app/`, `android/*.gradle`, `gradlew` | The generated Android project (Bubblewrap 1.27.0, `androidbrowserhelper` 2.8.0, committed). |
| `android/overlay/` | What the shell adds to it: the animated splash, the themes, the icon's layers (`res/`), the launcher activity, `DelegationService` and `NotificationPermissionRequestActivity` (`java/`). Bubblewrap rewrites `res/` and the Java on every update, so `patch-project.mjs` copies these back in. |
| `android/scripts/regenerate.sh` | `twa-manifest.mjs` → `bubblewrap update` → `patch-project.mjs` (manifest theme and delegation activity, adaptive icon, launcher activity, overlay Java/resources) → `render-assets.mjs` (splash PNGs, shortcut icons). |
| `android/scripts/create-upload-key.sh` | Creates the signing key, once. |
| `android/scripts/build-release.sh` | The signed APK (sideload) and AAB (Play). |
| `android/scripts/release-apk.sh` | Runs `build-release.sh` and publishes the `android-<version>-<code>` GitHub release with the APK and AAB (`gh`): what Obtainium offers the phone. |
| `android/scripts/play-*.mts`, `android/scripts/store-screenshots.mts` | Seed the private Play stack, capture the app, then frame the listing images. See [Store listing](#store-listing). |
| `docs/play/` | The store icon, feature graphic, seven phone images and the book fixture. |
| `web/public/.well-known/assetlinks.json` | Digital Asset Links. |
| `web/public/_headers` | Serves it as `application/json`, no redirect, cached an hour. |
| `web/app/pages/delete-account.vue`, `web/app/legal/deletion.ts` | `/delete-account`: the public deletion page Google Play's account-deletion requirement asks for (docs/legal-checklist.md). |

### The shell's choices

- Package `de.betterreads.app`, name and launcher label *BetterReads*, start URL `/`, scope the whole
  host, `standalone`, **no orientation lock** (the web manifest has none: the app turns with the phone).
- Colours from `design/tokens.json`: the status bar is the night room `#0e0c0a` until the page's own
  `theme-color` takes over; the navigation bar is the room per appearance (`#f4f0e9` light,
  `#0e0c0a` dark).
- Shortcuts (long press), mirrored from the web manifest: Search (`/?search=1`), Update progress
  (`/?progress=1`), Library (`/library`); their icons are `design/icons/app/shortcuts/*.svg`.
- Share target: the web manifest's `/share` (`title`, `text`, `url`, and EPUB files); BetterReads shows
  up in the share sheet for text, links and `application/epub+zip`.
- minSdk 26 (Android 8): adaptive icons and vector drawables everywhere, no legacy PNG icons. Target and
  compile SDK 36.
- Notifications delegation on (`enableNotifications: true`): `POST_NOTIFICATIONS`, `DelegationService`
  (enabled/exported, `SMALL_ICON`, `TRUSTED_WEB_ACTIVITY_SERVICE`) and
  `NotificationPermissionRequestActivity` are generated by Bubblewrap. Chrome asks the app's own
  Android permission on the member's tap through the helper's `checkNotificationPermission` /
  `getNotificationPermissionRequestPendingIntent` extra commands. The pinned
  `androidbrowserhelper` **2.8.0** (the latest release, 25 Nov 2026) still has the pre-fix notification
  status logic (upstream issue #646, fixed in PR #647 after that release), so `overlay/java/` replaces
  the library's `DelegationService.onExtraCommand` status handling and the permission request activity:
  - `checkNotificationPermission` answers `ASK` while Android would still show the `POST_NOTIFICATIONS`
    dialog (after one denial), `BLOCK` once it will not (a lasting denial, Android < 13 or target < 33),
    and clears the denial marker whenever notifications are enabled. The lasting-denial marker is a
    file in `noBackupFilesDir()`, not the library's Auto Backup `HAS_REQUESTED_NOTIFICATION_PERMISSION`
    preference, so a backup restore cannot block a fresh install with no dialog;
  - `NotificationPermissionRequestActivity` calls `requestPermissions(POST_NOTIFICATIONS)` and replies
    with allowed / ask / blocked using the same `shouldShowRequestPermissionRationale` rule (PR #647);
  - `patch-project.mjs` writes both overlay classes and points the manifest's activity declaration at
    `de.betterreads.app.NotificationPermissionRequestActivity` (`exported=false`; Chrome starts it
    through our mutable PendingIntent). `enableNotifications` still generates the service, permission,
    notification icon and library activity; the patch replaces the activity line. Drop the overlay
    status classes once a helper release with PR #647 is pinned.
  "Site settings" on (`enableSiteSettingsShortcut`, Bubblewrap default) gives Android's
  *Storage → Manage space* a way into Chrome's site settings.
- Fallback when the site does not vouch for the key: a Custom Tab (`fallbackType: customtabs`).
- `.epub` as a MIME type: Bubblewrap copies the share target's file filters into an intent filter, and
  `.epub` is an extension, not a MIME type (the install fails with `MalformedMimeTypeException`);
  `patch-project.mjs` removes it. `application/epub+zip` stays.
- Open with BetterReads: `LauncherActivity` declares a `VIEW` intent filter for `content` /
  `application/epub+zip` (`patch-project.mjs`); `overlay/java/LauncherActivity.java` turns that view
  into an explicit `ACTION_SEND` with `EXTRA_STREAM` before the library reads its intent (before
  `super.onCreate`), so the file reaches the site's `/share` confirmation exactly as a share does
  (the site takes files in no other way). Explicit class: the library's restart into its own task
  would otherwise resolve the intent to Android's share chooser. The confirmation tap still
  happens; the file stays on the device.

### Android gesture bar (edge-to-edge)

- Chrome owns the TWA window: the content is padded away from the navigation bar unless Chrome's
  `WebAppShortEdgesCutoutMode` feature is enabled.
- That feature is default-off in Chromium, with both parameters `enable_standalone` and `enable_twa`
  default-off; a standalone TWA therefore needs both. Chromium issue
  https://issues.chromium.org/issues/566271943 tracks TWA support.
- Chrome 156 fixed the navigation-bar colour / 3-button contrast regression (`android-browser-helper`
  issue #636, closed), but still keeps TWAs and WebAPKs on the padded layout.
- Opt-in on a phone: Chrome → `chrome://flags/#web-app-short-edges-cutout-mode` → **Enabled (Standalone
  and TWA also enabled)** → **Relaunch** Chrome → force-stop and reopen BetterReads. The site already
  declares `viewport-fit=cover` (`web/nuxt.config.ts`) and uses `env(safe-area-inset-*)`
  (`web/app/assets/css/main.css`), so no web change is needed. Experimental, owner-confirmed on his Android
  phone; reset the flag to Default to undo.
- No default rollout date or milestone is claimed. Until Chrome enables the feature by default, the only
  automatic-for-everyone option would be replacing the TWA with a WebView shell.

### Changing the address

`android/origin.txt` is the only place: `android/scripts/regenerate.sh` rewrites the host, start URL,
scope, share target, shortcuts and `assetStatements` from it. The new host has to serve
`/.well-known/assetlinks.json` too (it is the same file: both hosts are one Pages deploy today), and the
installed app then belongs to the new host only. `libellus.fabkho.dev` serves the same app, but a link
there opens in Chrome, not in the app (add it to `additionalTrustedOrigins` in `twa-manifest.mjs` if that
should change).

## Building

Tooling used (all current when this was written, 2 Nov 2026, except where noted):

| | |
| --- | --- |
| Bubblewrap | The committed shell pins `@bubblewrap/cli` **1.27.0**, Gradle **8.11.1**, Android Gradle Plugin **8.9.1**, and overrides `androidbrowserhelper` to **2.8.0** (the 17602/17701/17802/17901 splash handover needs it; the pinned Bubblewrap default is **2.7.4**). Upstream Bubblewrap **1.28.1** also uses helper **2.8.0** via the dependency update in 1.28.0. Treat a generator update separately from splash timing changes. |
| JDK | OpenJDK **17.0.20** (`brew install openjdk@17`; Bubblewrap's own choice, AGP 8.9 supports 17–21). |
| Android SDK | platform **36**, build-tools **36.1.0**, command-line tools 15641748 (`docs/TESTING.md` sets the SDK up for the emulator). |
| Node / pnpm | Node 24, pnpm 12. |

Once per Mac:

```sh
brew install openjdk@17          # keg-only: nothing global changes
yes | ~/Library/Android/sdk/cmdline-tools/latest/bin/sdkmanager "build-tools;36.1.0" "platforms;android-36"
# Bubblewrap reads where the JDK and the SDK are from here (it asks on first use otherwise):
mkdir -p ~/.bubblewrap && echo '{"jdkPath":"/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk","androidSdkPath":"'$HOME'/Library/Android/sdk"}' > ~/.bubblewrap/config.json
cd android && pnpm install
android/scripts/create-upload-key.sh        # the signing key, see Signing
```

- **A web change**: nothing to build.
- **A change to the shell** (`origin.txt`, `twa-manifest.mjs`, `overlay/`, the design icons):
  `android/scripts/regenerate.sh`, review and commit `android/`. It fetches the icons Bubblewrap wants
  from the *live* site, then replaces them with the shell's own.
- **A new APK to install**: its version is the web app's (`version.txt`: versionName, base versionCode
  `major·10000 + minor·100 + patch`, for example `1.79.1` → `17901`), so a newer web release is always a
  newer APK, which Android needs to update over an installed app. After a web release:
  `android/scripts/regenerate.sh`, commit, release build.
  A second APK of the same web version: `ANDROID_VERSION_CODE_OFFSET=1 android/scripts/regenerate.sh`.
  The current shell is `1.79.1` (`versionCode` 17901), the phone-verified current baseline (owner test,
  28 Dec 2026: "pretty good."): the `17802` 700 ms shell with early Chrome dispatch (`EARLY_DISPATCH_MS`
  150 ms before the system AVD ends, once the local frame is committed; the opaque launcher window stays
  up and the system splash fade still starts only at AVD end; the finish is held until `onStop()` and the
  system splash removal/fade are done, with the 5 s failsafe; see the splash notes). It supersedes the
  previous phone-verified baseline `1.78.2` (`17802`, 700 ms retime, owner: "looks good but I don't feel
  any real difference but should be fine.") and the previous verified glow baseline `1.77.1` (`17701`,
  1000 ms; owner: "Okay, this is now perfect."), which built on the older verified handover baseline
  `1.76.0` (`17602`, handover only; owner: very good, new baseline) and the older stable `1.73.0`
  (`17301`), with `androidbrowserhelper` 2.8.0. Its `versionCode` 17901 is higher than `17802`, `17701`,
  `17602`, `17501`, `17500` and `17301`, and it is signed with the same upload key, so it installs in
  place over all of them. The published README link points at `android-1.79.1-17901`.
  (Play wants a `versionCode` higher than the last upload on the track; the web version always is.)
- **The release build**: `android/scripts/build-release.sh [out-dir]` builds `betterreads-<version>-<code>.apk`
  and `.aab` into `/tmp/betterreads-android-release/` and copies the APK to `~/Downloads/BetterReads-<version>.apk`, signed with the key below, and warns when its
  fingerprint is not in `assetlinks.json`. Builds are never committed (`.gitignore`).
- **A debug build** for the emulator, signed with Android's per-machine debug key (uninstall a release
  build first, the signatures differ):
  `cd android && JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ANDROID_HOME=~/Library/Android/sdk ./gradlew assembleDebug`
  → `android/app/build/outputs/apk/debug/app-debug.apk`.

The committed project builds from a clean clone with exactly these steps (the first three of the block
above, `pnpm install`, the key, then `build-release.sh`); `regenerate.sh` is only needed to change the shell.

## Signing

Release signing is **owner-only**: `~/.android-keys/betterreads-upload.jks` is blocked by the CC
Safety Net for agents. A worker asked to produce a signed release reports that block and stops; it
never works around it or copies the key. UI previews use debug/unsigned builds, never the release key.

The APK is signed with a key that lives **outside the repository**:

| | |
| --- | --- |
| Keystore | `~/.android-keys/betterreads-upload.jks` (PKCS12, RSA 4096, valid 10 000 days) |
| Alias | `betterreads-upload` |
| Password | macOS login Keychain, account `betterreads`, services `betterreads-android-store` and `betterreads-android-key` (PKCS12 has one password for store and key: the same value under both) |
| SHA-256 | `8C:F9:C1:85:76:F1:27:ED:8F:2A:11:C4:50:B2:B9:27:9F:71:94:46:0E:C6:81:B6:1B:E6:FD:85:7E:9E:86:AD` (public: it is in `assetlinks.json`) |
| Backup | **Bitwarden: one login item, "Libellus – Android upload key (BetterReads)"** — the password in its password field and the `.jks` as base64 in its notes (attachments need Premium; restore with `echo '<line>' \| base64 -d`). SHA-256 `cb23489e…f77190` of the store file, 4352 bytes. The Keychain alone dies with the Mac. |

`create-upload-key.sh` creates it (refusing to overwrite one), stores a random password in the Keychain
and prints the fingerprints. Read the password back with
`security find-generic-password -a betterreads -s betterreads-android-store -w`; print the fingerprints
again with `keytool -list -v -keystore ~/.android-keys/betterreads-upload.jks -alias betterreads-upload`
(JDK 17's `keytool`).

**Lose the key and the sideloaded app can no longer be updated in place**: a new key means uninstalling
and installing again, and a new fingerprint in `assetlinks.json`. The app is enrolled in Google Play's
App Signing: the same key is the *upload* key; Play signs what people install with its own key,
whose fingerprint goes into `assetlinks.json` next to this one, and a lost upload key can be reset in
Play Console (App integrity) without publishing a new app. An APK from this key cannot be updated in
place by the Play build (and the other way round).

**Keep safe (back up together, never in the repo):** `~/.android-keys/betterreads-upload.jks` and the two
Keychain items `betterreads-android-store` and `betterreads-android-key` (account `betterreads`; the same
password under both).

Nothing of the key is ever committed: `.gitignore` refuses `*.jks`, `*.keystore`, `*.p12`, `*.pk8`.

## Installing and updating by hand

The APK is `~/Downloads/BetterReads-<version>.apk` after `build-release.sh` (also in
`/tmp/betterreads-android-release/`, next to the AAB). **The full-screen app needs
`assetlinks.json` live** (next section; the upload-key and Play entries are live today), so install after the web app is deployed.

1. Check the file you carry: `shasum -a 256 BetterReads-1.38.0.apk`
   (`73c90e206becfaa45c08ad889cdec5808602ae464148865bbcd02eb51fb34bb4` for the first build, 1.38.0) and, optional,
   `$ANDROID_HOME/build-tools/36.1.0/apksigner verify --print-certs BetterReads-1.38.0.apk`: the certificate
   SHA-256 has to be the key's below.
2. **adb** (phone with Developer options → USB debugging, cable or `adb pair` over Wi-Fi):
   `adb install -r ~/Downloads/BetterReads-1.38.0.apk`. `-r` updates in place, keeping the app.
3. **Or the file**: get the `.apk` onto the phone (Drive, Signal's "Note to self", a USB cable) and open it
   there. Android asks to *allow installing from this source* (the app you opened it from: Files, Chrome,
   Drive), once: Settings → Apps → Special access → Install unknown apps. Play Protect may ask to scan an app
   it has not seen: "Install anyway".
4. Open BetterReads. **No address bar** = verified. If Chrome shows one, see *Digital Asset Links*.
- **Updating**: after a web release run `regenerate.sh` and the release build, install it the same way:
  it has to be signed with the same key. `17901` (`versionCode` 17901) is signed with the upload key and its
  `versionCode` is higher than `17802`, `17701`, `17602`, `17501`, `17500` and `17301`, so it installs in place over all of them.
  Nothing to do for a web change.
- **Updates from GitHub Releases (Obtainium)**: every shell has a release tagged
  `android-<version>-<code>` (e.g. `android-1.86.0-18600`) on the public repository with
  `betterreads-<version>-<code>.apk` and `.aab` attached. Point
  [Obtainium](https://obtainium.imranr.dev) at `fabkho/libellus`: it finds the newest release that
  carries an APK and offers the update; the versionCode rises with every web release, so Android
  installs it in place over the sideloaded app (the same upload key). A web release without a shell
  build has no APK asset and is skipped. The web app updates from the site as ever.
- **Publishing a shell (`android/scripts/release-apk.sh`)**: after a web release has bumped
  `version.txt`, run `android/scripts/regenerate.sh`, commit and merge the regenerated `android/`
  project, then `android/scripts/release-apk.sh` (local, owner-signed): it checks the shell matches
  `version.txt` and `manifest-checksum.txt`, runs `build-release.sh`, and creates/uploads the
  `android-<version>-<code>` GitHub release with the APK and AAB (or uploads over an existing one).
  `--notes-file <file>` supplies release notes (the default notes carry version, sizes and
  SHA-256s), `--title` the title, `--draft` a draft. It needs `gh` logged in, the upload key and its
  Keychain passwords; no CI secret is involved. Built APKs stay downloadable from the releases page.
- **Uninstall**: Settings → Apps → BetterReads. The site's data is Chrome's, not the app's.

### What works inside the app (microphone, vibration, push)

The app is Chrome with its address bar off, so it gets Chrome's web platform and Chrome's permission
prompts for `https://betterreads.de`; the only manifest permission it declares is `POST_NOTIFICATIONS`
(Android 13+) for the notification delegation below.

- **Microphone** (voice messages, hold to record): the page asks with `getUserMedia`; Chrome shows its own
  prompt for the site (and Android's microphone prompt for Chrome the first time), once; the choice is
  Chrome's site setting. Nothing blocks it: `web/public/_headers` sends `Permissions-Policy: …microphone=(self)…`
  (and `camera=(self)` for the barcode scanner; the camera goes the same way). Not tried on the emulator:
  it needs a signed-in member.
- **Vibration** (the haptics while recording): `navigator.vibrate` needs no permission.
- **Push** (the import notification and the general notifications): standard Web Push through the same service
  worker and Chrome's connection. The TWA manifest sets `enableNotifications: true`, so the shell enables
  `DelegationService` and declares `POST_NOTIFICATIONS`: notifications use BetterReads' app name and icon, and
  the member's tap on Settings → Notifications → Enable opens Android 13+'s own dialog ("Allow BetterReads
  to send you notifications?") through Chrome's delegation (not a Chrome site prompt). One denial keeps the
  button available and the next tap asks Android again; a lasting denial (second denial / "don't ask again"),
  shown as blocked, is changed in Android Settings → Apps → BetterReads → Permissions → Notifications.
  After a new shell or permission change, Chrome reads delegation once per Chrome process and keeps the old
  TWA task/cache across an APK update: close Chrome or swipe BetterReads from Recents once after installing
  a new shell; if the page still says blocked after allowing in Android Settings, force-stop Chrome (or
  restart the phone) so it re-reads the app's permission. Notifications use Chrome's delivery; there is no
  FCM SDK or second channel. An installed APK built before this flag still receives Web Push through Chrome's
  own identity and permission. Verify on a phone with a signed-in member and the VAPID keys (not tried here);
  the delegation change needs an owner-signed APK release and reinstall (docs/ANDROID.md, "Owner's steps").

## Digital Asset Links

`web/public/.well-known/assetlinks.json` holds one statement for `de.betterreads.app` with the list of
fingerprints (32 colon-separated upper-case hex pairs):

the signing key above (the upload key; the sideloaded APK), and Play's three app signing key certificates, added
26 Dec 2026 (Play re-signs what people install with its own key; quantum-ready hybrid signing):
the classical key for older devices (`A1:A6:0E:3C:…:28:70:61`, the fingerprint the page's Digital Asset Links
JSON snippet carries), the new classical key (`DB:65:BE:51:…:4C:48:1F:95:85`) and the post-quantum ML-DSA-65
key (`82:9E:CA:4A:…:72:1C:BC`), the last two for Android 17 and later. **Every SHA-256 shown on the Play
App Signatur page belongs here**; a fingerprint missing means a phone on that Android version shows Chrome's
address bar.

`betterreads.de` and `libellus.fabkho.dev` are one Pages deploy, so both serve the file; the entry is
about the app's package and key, not a host, and the app opens `https://betterreads.de` only.

The file has to come back from https://betterreads.de/.well-known/assetlinks.json with status 200,
`Content-Type: application/json` and **no redirect**. `web/public/_headers` sets the type and an hour's
cache; `nuxt generate` copies both into `.output/public/`. **The live site serves all four fingerprints
today** (checked 27 Dec 2026: `200 application/json`, no redirect; the list matches Play Console), so the
sideloaded APK and the Play-installed app are verified.

### Owner steps

1. Check the live file (it is already deployed; after any change to `assetlinks.json`, merge and let Pages
   deploy first):
   ```sh
   curl -sI https://betterreads.de/.well-known/assetlinks.json    # 200, content-type: application/json, no location:
   curl -s 'https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://betterreads.de&relation=delegate_permission/common.handle_all_urls'
   ```
   The second shows `de.betterreads.app` with the fingerprint. If you change `origin.txt`, check that host.
2. Build and install the APK ([above](#installing-and-updating-by-hand)). Open it: **no address bar** means
   it is verified. A bar means it is not: look at the two checks, then clear Chrome's data for the site
   (Chrome caches a failed verification) or reinstall the app.
3. Check that links open in the app: `adb shell pm get-app-links de.betterreads.app` should say `verified`
   for `betterreads.de` (Android checks at install; `adb shell pm verify-app-links --re-verify de.betterreads.app`
   asks again). Without it a `https://betterreads.de/…` link opens in Chrome, as on the emulator below.
4. Check the splash handover once on the phone: `adb logcat -s SplashScreenStrategy` after a launch
   should **not** say `Failed to transfer splash image` (see the splash notes: on the emulator,
   unverified, it did).

### On the emulator, without the deploy

Chrome has a command-line flag that skips the verification for one origin. With it the emulator behaves
like a verified phone as far as the address bar goes (`docs/TESTING.md` has the rest of the emulator
setup; Chrome prints a *"Chrome is loading flags from a command-line file"* banner):

```sh
adb shell 'echo "_ --disable-fre --no-default-browser-check --no-first-run --disable-digital-asset-link-verification-for-url=\"https://betterreads.de\"" > /data/local/tmp/chrome-command-line'
adb shell am set-debug-app --persistent com.android.chrome
adb shell am force-stop com.android.chrome
```

This is not the real thing: Android's own link verification (links opening in the app by themselves)
still needs the live file. For the test below, the app was allowed to open the domain's links by hand:
`adb shell pm set-app-links-user-selection --user 0 --package de.betterreads.app true betterreads.de`.

## The splash

Android 12+ draws a **system splash** when the app starts: the night room, and the app's
`windowSplashScreenAnimatedIcon`, here `drawable/splash_icon.xml`, an AnimatedVectorDrawable of the mark
(`android/overlay/res/`). The brand motion (`design/logo-options/6-lamp-over-page/motion/`,
`docs/MOTION.md`: the pages arrive over `gentle`, the lamp rises behind them and its glow swells over
`wave`, 1900 ms in all) is cut to what the system allows. The current shell `17901` plays it in **700 ms**:
the pages arrive over 140 ms from 84 ms, the lamp rises over 476 ms from 119 ms on the `standard` curve,
the glow's broad outer veil (`glowVeil`) swells over 546 ms from 154 ms (154–700 ms) and its warm core
(`glowCore`) over 490 ms from 210 ms (210–700 ms), both on the `wave` curve; the stagger makes the wider,
softer glow bloom and settle rather than fade flat, everything at rest at 700 ms.
`windowSplashScreenAnimationDuration` is 700 (within the system's 1000 ms cap). It is the same motion,
order, overlap, geometry and final frame as the previous `17802` and `17701` baselines, with every start offset and
duration scaled by 0.7 (the `17701` 1000 ms predecessor: pages 120–320 ms, lamp 170–850 ms, veil 220–1000 ms,
core 300–1000 ms). `17901` keeps the `17802` 700 ms animation and adds early Chrome dispatch (150 ms before the
system AVD ends once the local frame is committed; the system splash fade still starts at AVD end; see below).
The owner's real-phone test on 28 Dec 2026 accepted `17901` as the current baseline: "pretty good." The
`17802` predecessor (same animation without early dispatch; owner test 28 Dec 2026: "looks good but I don't feel
any real difference but should be fine.") remains the previous phone-verified 700 ms baseline. The emulator AVD
ends about 300 ms earlier than `17701`; the phone test showed no regression. The last
frame is the app icon's mark at 1.5× on the night room, with the lamp's glow: two monochrome radial
layers, a broad low-opacity veil (radius 86, stops 0.24 / 0.19 / 0.11 / 0.04 / 0.01 / 0 at 0, 0.2,
0.45, 0.7, 0.88, 1) and a warm core (radius 40, 0.40 / 0.26 / 0.10 / 0.02 / 0 at 0, 0.25, 0.55, 0.8,
1), both centred on the lamp's sun `(144, 134.6)` in the 288 dp canvas and both reaching zero before
the 192 dp circle mask's edge (the top edge is 86.6 dp away), so the mask never clips the halo and no
ring shows; `render-assets.mjs` draws the same layers into `drawable-*/splash.png`.

**The launcher theme must not be translucent.** `LauncherTheme` extends `Theme.Material.NoActionBar` and
sets `android:windowIsTranslucent=false` in both `res/values/themes.xml` and `res/values-v31/themes.xml`
(patch-project copies `android/overlay/res/` over the app's). A translucent launcher window (as Bubblewrap's
bare `Theme.Translucent.NoTitleBar` was) makes Android 12+ **suppress the system splash screen** and its
animated icon altogether: the launch shows only the transparent window (night room, or blank) and then
Chrome's own launch icon. Keep the theme opaque so the system draws the splash and calls the exit listener.

What is true, measured on the emulator (Pixel 9 image, Android 17, Chrome 156, software GPU: slower than
a phone, so only the shape matters):

- **The animation is the system's; the shell prepares its handover in parallel and keeps the opaque local
  launcher window until Chrome covers it** ([Real-phone history and kept handover](#real-phone-history-and-kept-handover)):
  `LauncherActivity` starts the local splash (`splash.png`) and the TWA preparation (service bind, session
  and splash bitmap transfer) during the system AVD instead of waiting for it, waits for a committed local
  frame (`splash.png`; pre-draw plus frame commit with a 250 ms failsafe; the AVD wait has an 1100 ms
  failsafe) and dispatches Chrome `EARLY_DISPATCH_MS` (150 ms) before the system AVD ends, with no requested
  window transition. The opaque local launcher window stays underneath Chrome and the system splash fade
  still starts only at AVD end: it flattens and fades the system splash out over 150 ms (next bullet) and
  removes it, while the finish is held until both `onStop()` (Chrome covers the launcher) and the system
  splash removal/fade are done, with a 5 s failsafe and an `onResume()` completion if a paused dispatch
  returns. Existing tasks, deep links, shortcuts and shares route without waiting. The real-phone test is
  the gate for any handover change;
  the emulator only shows the shape. (The old 17301 flow faded and removed the system splash and finished
  the launcher right after dispatch; with helper 2.8.0's translucent Chrome activity that lost the
  opaque underlay.)
- **No glow pulse in the cross-fade (17301)**: the Android 12+ animated icon is hosted in a translucent
  `SurfaceView` (`SplashScreenView.getIconView()`), and `SplashScreenView.setAlpha()` fades that `SurfaceView`
  separately from the rest of the view. Cross-fading it over the identical translucent glow in `splash.png`
  (the 17202 shell) double-composited the glow: mid-fade the amber brightened ~10–12% (center ROI 19 → 21).
  Since 17301, `LauncherActivity` replaces the system icon view just before the 150 ms fade with an ordinary
  full-screen `ImageView` carrying the opaque `@color/night` background and the centered `@drawable/splash`
  bitmap — the same image as the launcher's own splash view — so one normal view hierarchy fades
  pixel-identically over the local view and the center brightness stays flat. This fixes the system-to-local fade,
  not the separate local-to-Chrome transition.
- **The window opens over the first ~300 ms of the animation** (the system's launch transition), so the
  first beat is delayed to stay unseen: 120 ms in the 1000 ms `17701` predecessor, 84 ms in `17802`/`17901` (0.7
  scale). Tuned by eye on the emulator; worth one look on the phone.
- **Chrome owns the next two stages**: native launcher → Chrome splash/window, then Chrome → first web UI.
  [Helper 2.8.0](https://github.com/GoogleChrome/android-browser-helper/pull/648) fixes the splash URI grant
  Chrome 152+ requires. On transfer success Chrome opens a [translucent Custom Tab](https://chromium.googlesource.com/chromium/src/+/main/chrome/android/java/src/org/chromium/chrome/browser/browserservices/ui/splashscreen/trustedwebactivity/TwaSplashController.java)
  and paints the supplied bitmap. On transfer failure the helper skips both splash parameters and its
  zero-transition call. That is a different window path, not evidence that origin verification failed.
  Chrome [dismisses its splash](https://chromium.googlesource.com/chromium/src/+/main/chrome/android/java/src/org/chromium/chrome/browser/browserservices/ui/splashscreen/SplashController.java)
  around compositor paint/load, not when Nuxt's UI is usable. The live manifest's night `background_color`
  does not guarantee a matching first web frame.
- **Below Android 12** (API 26–30; not tested, no image) there is no system splash animation: the window
  background is the night room, then the launcher's own splash view (`splash.png`, the last frame,
  static), then Chrome's. The animation cannot be
  longer than 1000 ms or loop, and nothing the shell draws can stay up until the page paints: Chrome's
  window is on top by then. The brand motion's third beat (the wordmark, the app fading in) is the web
  page's own and starts when the page paints.

### Real-phone history and kept handover

| APK | Report on the owner's phone |
| --- | --- |
| `17300` (helper 2.8.0, no visible local splash) | Home wallpaper for about 0.5 s. Reverted in #779. |
| `17301` (helper 2.7.4, flattened fade) | Smooth at the time of the test; previous older stable, now superseded as the baseline. |
| `17500` (same flattened fade, helper 2.8.0) | Wallpaper, then a Chrome icon pop. Superseded regressed test build. |
| `17501` (back to 2.7.4) | Leftward slide, white flash and about 200–500 ms of black. Superseded regressed test build. |
| `17602` (helper 2.8.0, kept handover) | 28 Dec 2026 owner test: "it's very good now I would say it's the new baseline". Older verified handover baseline (handover only); superseded by 17701. |
| `17701` (helper 2.8.0, kept handover, wider softer glow, 1000 ms) | 28 Dec 2026 owner test: "Okay, this is now perfect." Previous verified glow baseline; superseded by 17802. |
| `17802` (helper 2.8.0, kept handover, wider softer glow, 700 ms retime) | 28 Dec 2026 owner test: "looks good but I don't feel any real difference but should be fine." Previous phone-verified baseline (700 ms); no regression. |
| `17901` (helper 2.8.0, kept handover, 700 ms glow, early Chrome dispatch 150 ms before AVD end) | 28 Dec 2026 owner test: "pretty good." Current phone-verified baseline; no regression. |

`17301` and `17501` have identical executable and resource payloads. Decoded manifests differ only in
version code and name. The different phone reports are not a controlled comparison: Chrome version and
state, Android transition, and live web content can change without an APK code change.

`17602` (`1.76.0`, `versionCode` 17602, older verified handover baseline (handover only)) keeps `androidbrowserhelper`
2.8.0 and the 17301 flattened fade, and keeps the opaque local launcher window until Chrome covers it. The
service bind, session and splash bitmap transfer run in parallel with the system AVD; the TWA is dispatched
with no requested window transition (`FLAG_ACTIVITY_NO_ANIMATION`, zero `overrideActivityTransition`); the
launcher finishes on `onStop()` when Chrome covers it, with a 5 s failsafe and an `onResume()` completion when
a paused dispatch returns. Browser dispatch still waits for the end of the system AVD animation and a
submitted local frame only for cold icon launches; existing tasks, deep links, shortcuts and shares route
without waiting. The glow polish was not part of 17602; it landed in 17701 (#799).

`17701` (`1.77.1`, `versionCode` 17701, previous verified glow baseline, 1000 ms) keeps the 17602 handover and adds the wider, softer
two-layer splash glow from #799: the broad low-opacity veil `glowVeil` (radius 86, stops 0.24 / 0.19 / 0.11 /
0.04 / 0.01 / 0) swells 220–1000 ms and the warm core `glowCore` (radius 40, 0.40 / 0.26 / 0.10 / 0.02 / 0)
300–1000 ms, both on the `wave` curve, in the animated icon and `splash.png`. The owner's real-phone review on
28 Dec 2026 called it perfect; the glow polish is no longer a follow-up. It was superseded by the `17802` 700 ms retime, which keeps the same glow and handover.

The previous phone-verified baseline `17802` (`1.78.2`, `versionCode` 17802) keeps the `17701` handover
and wider, softer two-layer glow and retimes the same animated splash from 1000 ms to 700 ms (all start
offsets and durations scaled by 0.7, same order, overlap, geometry, helper 2.8.0, handover and final frame;
see “The splash”). It was built as `android-1.78.2-17802` and attached to its GitHub release. The owner's
real-phone test on 28 Dec 2026: "looks good but I don't feel any real difference but should be fine."
Accepted as the baseline then, with no regression; the 700 ms retime moves the emulator AVD end about
300 ms earlier, though the owner did not feel a dramatic speed difference on the phone.

**Current baseline `1.79.1` (`versionCode` 17901)**: cold icon launches dispatch the TWA `EARLY_DISPATCH_MS`
(150 ms) before the system AVD ends, once the local frame is committed, while the opaque launcher window stays
up and the system splash fade still starts only at AVD end. The finish is held until both `onStop()` (Chrome
covered) and the system splash removal/fade are done, with the existing 5 s failsafe. On `glow-splash-pixel`
(Pixel 9, Android 17, Chrome 159.0.8154.112) against `17802` (8 cold runs each; plus 4 cold runs on the final
`1.79.1`/17901 APK): Chrome `TranslucentCustomTabActivity` `Displayed` median 927.5 → 764.5 ms (-163 ms;
final APK 4 runs: 747 ms, -180.5 ms; clean-install 4+4: 939 → 820.5 ms, -118.5 ms), while AVD end
(738.5 → 733 ms), system splash removed (913.5 → 915.5 ms) and launcher finish (1441 ms baseline vs 1424.5 ms
over all 12 candidate runs; noisy/live site) did not improve consistently. Frames show no white flash, wallpaper
gap or blink; at-rest full-frame MAE vs `17802` is 0.029–0.059% (icon crop 0.070–0.080%). The owner's
real-phone test on 28 Dec 2026 accepted it as the current phone-verified baseline: "pretty good." The
candidate's risks are gone and the phone gate is met. Helper 2.8.0 already calls `CustomTabsClient.warmup(0)`
unless Chrome supports launch-without-warmup (Chrome 159 does); a forced explicit warmup was slower (Chrome
`Displayed` median ≈999 ms vs ≈733–765 ms), so it is not used. It is built as `android-1.79.1-17901`, attached
to its GitHub release, and the README link points to it; its AAB is not uploaded to Play, which still holds
`16802` (`1.68.2`).

On an isolated Android 17 / Chrome 159.0.8154.112 emulator, signed APKs gained Android App Links status
`verified` and opened fullscreen without the Chrome origin-verification bypass. `17301` and `17501`
logged `Failed to transfer splash image` and started a regular `CustomTabActivity`; `17500` and
`17602` used `TranslucentCustomTabActivity`. `17602` kept the local launcher until `onStop()` and
showed no wallpaper reappearance in a recorded cold launch. It still showed a blank web/Chrome frame
before sign-in. These runs distinguish the two window paths; they do not establish which surface caused
the phone's flash or prove a speedup. The owner's real-phone test on 28 Dec 2026 then confirmed `17602`
as very good and the new baseline (handover only), `17701` with the wider, softer glow as perfect, and
`17802` (700 ms retime) as the accepted baseline then ("looks good but I don't feel any real difference
but should be fine."); the final real-phone test on 28 Dec 2026 accepted `17901` (early dispatch on the same
700 ms shell) as the current baseline ("pretty good.").

To validate any later shell change, compare several starts each with both processes cold, Chrome warm, and
an existing TWA task; record tap → first usable web UI and inspect the recording separately for wallpaper or
a blank frame. If the remaining gap starts after Chrome's splash fades, measure the earliest painted HTML and
JS boot on the web side; `am start -W` reports Activity startup, not web readiness.

## Checked on the emulator

Emulator: `libellus-pixel` (Pixel 9, Android 17 / API 37, Google Play image, Chrome 156), release APK,
Chrome's verification skipped by the flag above, the live site (signed out).

| Check | Result |
| --- | --- |
| Install, cold launch | Installs (`adb install`); the launcher icon starts it; the splash animation plays; Chrome opens the site **without an address bar** |
| Launcher icon | Night circle with the mark, **no Chrome badge** |
| Themed icon (Android 13+) | Wallpaper & style → Icons → Minimal: the monochrome layer, tinted |
| Shortcuts | Long press: Search, Update progress, Library, with their icons; Update progress opens the app |
| Share target | BetterReads is in Chrome's share sheet; picking it starts the app. Signed out, so the app lands on sign-in: the `/share` handling after sign-in is not exercised |
| Open with BetterReads (EPUB) | Debug build on the emulator, `am start -a android.intent.action.VIEW -d content://com.android.externalstorage.documents/document/primary%3ADownload%2Ftest-book.epub -t application/epub+zip --grant-read-uri-permission -n de.betterreads.app/.LauncherActivity`: the TWA opens, Chrome's share target keeps the file (`libellus-shared-ebooks`: `/__shared/<id>/0` and `/meta`), and signed out `/share?ebooks=<id>` keeps `libellus.pendingShare` and lands on `/sign-in`. A launcher start is unchanged, and a VIEW while the app is already open starts a fresh pending share |
| Back | Sign-up → back → sign-in → back leaves the app, as a PWA does |
| Deep link | `https://betterreads.de/book/<id>` opens in the app once the domain is verified (the assetlinks file is live; on the emulator the test below allows the domain's links by hand); signed out the app redirects to sign-in; signed in, the `/book/<id>` route host lands on Home and opens the Book sheet |
| Service worker | Registered and controlling in the TWA (`display-mode: standalone`, referrer `android-app://de.betterreads.app/`); same worker as in Chrome |
| "New version available" sheet | Not exercised: there is no new version to find without a deploy. Nothing in the shell touches the worker |

The table above does not cover verified origin, signed-in screens (voice messages, push; the `/share`
confirmation and *Add* in the app), or Android < 12. The separate signed-APK tests and physical phone
reports are in “The splash” above.

## Google Play (internal and closed testing; production not available yet)

Play Console is set up (checked 27 Dec 2026): developer account `7923374845440766123`, app
*BetterReads* (`de.betterreads.app`, `4976231062422956795`). Publishing overview: no unpublished
changes and nothing under review; last published 27 December 2026. Store listing and App content are
approved; the listing images are in `docs/play/`, the texts and answers below.

| Track | Status on 27 Dec 2026 |
| --- | --- |
| **Internal testing** | Active: `16802` (`1.68.2`), available to internal testers, published 26 Dec 21:27. |
| **Closed testing** (Alpha) | Active: `16802` (`1.68.2`), updated 27 Dec 2026. |
| **Production** | Inactive: production access blocked, 0 testers opted in. Needs the closed-test gate below (at least 12 testers opted in for 14 days). |

The latest committed shell in the repository is `1.79.1` (`versionCode` 17901), the phone-verified current
baseline (owner test, 28 Dec 2026: "pretty good."): the `17802` 700 ms retime with early Chrome dispatch
(`EARLY_DISPATCH_MS` 150 ms before the system AVD ends, once the local frame is committed; the system splash
fade still starts only at AVD end; the finish is held until `onStop()` and the system splash removal/fade are
done, with the 5 s failsafe), on top of the previous phone-verified baseline `1.78.2` (`17802`, 700 ms retime;
owner: "looks good but I don't feel any real difference but should be fine."), the previous verified glow
baseline `1.77.1` (`17701`, 1000 ms; owner: "Okay, this is now perfect."), the older verified handover baseline
`1.76.0` (`17602`, handover only; owner: very good, new baseline) and the older stable `1.73.0` (`17301`), with
`androidbrowserhelper` 2.8.0 (merged; see “The splash”). The signed test builds `17500` and `17501` were
regressed builds and are superseded; see “The splash” for their distinct reports. The published README link
points at `android-1.79.1-17901`. Play still holds `16802` (`1.68.2`) on both tracks: the newer AABs, including
`17701`, `17802` and `17901`, have not been uploaded yet; `17901`'s AAB is built and attached to its GitHub
release. The live web app is already `1.80.0` and later; the installed TWA loads that site, so web releases
update automatically and the shell version lags the web version.
The public deletion page `/delete-account` is live (`docs/legal-checklist.md`).

### The tracks, and the 12 testers

| Track | Who installs | Gate |
| --- | --- | --- |
| **Internal testing** | Up to 100 Google accounts you add by email | Usually none, but Google can review a first release on a track; normally available in seconds. The app is not listed and cannot be searched on Play — testers get the opt-in link. |
| **Closed testing** | A group you control (email list or Google Group) | App setup (store listing, App content) complete; Google reviews the release. The gate to production, below. |
| **Open testing** | Anyone | Only after production access. |
| **Production** | Anyone in the world | For a **personal developer account created after 13 Nov 2023**: a closed test with **at least 12 testers opted in continuously for the previous 14 days**, then *Apply for production* on the Dashboard and answer the questions about your testers and their feedback. |

- **Internal testing is the invite-only app's home**: a link you send, they install from Play, done.
  It can stay that way forever; no listing is public, no search, no ratings. Google can still review the
  first release on a track (allow time for that first rollout); later internal updates are normally instant.
- **The 12 testers** are ordinary Google accounts, not professionals: friends with Android phones and a
  Google account on the phone's Play Store (the same account you add to the list). They open the opt-in
  link, tap *Become a tester*, install, and **stay opted in for the 14 days**. Play Console counts the
  opt-ins and the days itself and unlocks *Apply for production* when both are met. Google does not
  interview them, but it rejects applications with *insufficient tester engagement*: have them actually
  use the app (sign in with an invite code, add books, rate one, update progress). Recruit about 15:
  one dropout restarts the wait. **The clock only runs on closed testing, not internal**, so for the
  production path put the first AAB on closed testing with the friends.
- **Production is a public listing**: searchable, with screenshots, a rating and public reviews — even
  while sign-up still needs an invite code. And it adds Google's review of the application (allow days).
  Organisation accounts skip the 12-tester rule but need a D-U-N-S number and business verification —
  not worth it for one hobby app.

### Trader status (DSA): declare **non-trader**

Every account declares whether it is a trader or non-trader (new accounts at signup, older ones by
1 Feb 2027). A *trader* acts for purposes relating to trade, business, craft or profession: monetisation
(ads, in-app purchases, a paid app, affiliate income), a business setup, a D-U-N-S number. BetterReads is
free, has no ads and no monetisation, run as a private project: declare **non-trader**. Users in the
EEA and UK then see that statutory consumer-protection rights do not apply to the contract, and nothing
of the owner is published. A trader on a personal account would have to show a **phone number and
address on the listing** (to everyone from 1 Mar 2027). Google forbids declaring non-trader while
earning money: re-declare if the app ever does (affiliate links, #213).

### Owner's steps

Done (checked 27 Dec 2026): the developer account (personal, $25, identity verification), the app
*BetterReads* (`4976231062422956795`), the upload key backup in Bitwarden (19 Dec 2026), the store
listing and App content (approved), Google-generated Play App Signing keys with all three certificates
in `assetlinks.json` (added 26 Dec 2026; live and matching Play Console), and the first release `16802`
(`1.68.2`) on internal testing (published 26 Dec 21:27) and closed testing Alpha (updated 27 Dec 2026).
No unpublished changes and nothing under review.

Remaining:

1. **Upload a newer AAB**: the Play tracks hold `16802` (`1.68.2`); the repository shell is `1.79.1`
   (`17901`), the phone-verified current baseline (early Chrome dispatch on the 700 ms retime, accepted
   "pretty good.") on top of the previous phone-verified baseline `1.78.2` (`17802`, 700 ms retime), the
   previous verified glow baseline `1.77.1` (`17701`, 1000 ms, perfect), the older verified handover
   baseline `1.76.0` (`17602`, handover only) and the older stable `1.73.0` (`17301`); the newer AABs,
   including `17701`, `17802` and `17901`, are not uploaded yet (`17901`'s AAB is built and attached to its
   GitHub release).
   After a web release run `android/scripts/regenerate.sh`, commit, then
   `android/scripts/build-release.sh` → `/tmp/betterreads-android-release/betterreads-<version>-<code>.aab`
   (and the APK for sideloading). In Play Console: *Test and release* → *Testing* → *Closed testing* →
   *Alpha* (and *Internal testing* for internal testers) → *Create new release* → upload the `.aab`,
   release notes, *Save* → *Review release* → *Start rollout*. Wait for Google's review of the release
   (a first release on a track, or any reviewed release, can take time; later updates are normally
   instant). Upload manually in Play Console, or through a Play Developer API service account when one
   is configured: none exists today (`~/.config/betterreads-play/service-account.json` is missing).
2. **Testers**: *Internal testing* → *Testers* and *Closed testing* → *Testers* → add the email list
   (up to 100 Google accounts) or Google Group, save, send the opt-in link. Each tester opens it on the
   phone signed in with that account, taps *Become a tester* and installs from Play. Give them invite
   codes (`docs/OWNER.md`, the Waitlist screen) — BetterReads needs one to sign up. Closed testing Alpha
   currently has **0 testers opted in**; for the production path recruit about 15 and have them stay
   opted in continuously for 14 days.
3. **Check on a phone**: no address bar, the splash, the themed icon, the shortcuts, the share sheet, a
   `https://betterreads.de/book/<id>` link opening in the app, signing in (invite code + mailed code),
   a voice note (microphone prompt), the import's push notification and the general Notifications settings
   (Settings → Notifications: enable, receive a follow request/like/goal, tap opens the right screen, Android 13
   asks for BetterReads' notification permission on the delegation build). The physical phone splash reports
   and the separate emulator comparison are in “The splash” above; the other checks are emulator-only.
4. **Notification delegation APK (owner-signed)**: `enableNotifications: true` is set in `android/scripts/twa-manifest.mjs`/`twa-manifest.json`, the committed manifest declares `POST_NOTIFICATIONS` and `DelegationService`, and the shell overlays the PR #647 permission status/request logic (`android/overlay/java`, docs/ANDROID.md, “The shell's choices”). Build the next APK with `build-release.sh`; after installing it, close Chrome or swipe BetterReads from Recents once so Chrome registers the new shell. On the phone: Settings → Notifications → Enable should show Android's "Allow BetterReads to send you notifications?" dialog; denying once leaves Enable available and asks again on the next tap; allowing in Android Settings and tapping again should enable without a Chrome restart after one denial. The already-installed pre-delegation shell continues to receive Web Push through Chrome's identity. No agents sign or publish it.
5. **Production, later**: once the closed test has at least 12 testers opted in continuously for the
   previous 14 days, *Apply for production* on the Dashboard and answer the form (how hard testers were
   to find, what they used, a summary of their feedback). Then *Production* → create the release.
   *App access* for the reviewers: the dedicated reviewer sign-in described under App content below
   (a mailbox they can open plus an invite code, not an invite code alone).

Every later release: `android/scripts/regenerate.sh` (after a web release), commit,
`build-release.sh`, *Create new release* on the track, upload (or via a service account when one is configured; none yet). Fingerprints do not change.

### Store listing

*Grow users* → *Store presence* → *Main store listing*:

| | |
| --- | --- |
| App name | BetterReads |
| Short description (≤ 80) | Your books: what you want to read, what you are reading, what you have read. |
| Full description (≤ 4000) | BetterReads keeps your reading quietly: the books you want to read, the one on your nightstand and everything you have finished, with the dates, your progress, your stars and your reviews. Find any book by title, author or ISBN (or scan its barcode), keep collections, see your year in reading. Light and dark, works offline, no ads, no tracking. BetterReads is invite-only: you need a code from someone who uses it. |
| App icon | `docs/play/icon-512.png` (512 × 512; Play rounds it) |
| Feature graphic | `docs/play/feature-graphic.png` (1024 × 500) |
| Phone screenshots | `docs/play/phone-1-home.png` through `phone-7-pick.png` (1080 × 1920 each): Home, the 3D shelf, book details, EPUB reader, Friends, Search and the horizontal shelf before and after selecting a book. |
| Category | Books & Reference |
| Contact email | fabian@fabkho.dev |
| Website | https://betterreads.de |
| Privacy policy | https://betterreads.de/privacy |

#### Regenerate the listing images

The images are for **owner review before upload**. The covers are third-party artwork from Open
Library and Hachette (the red *Hyperion* jacket on Friends and the horizontal shelf). The shelf’s
book sheet shows a short synopsis from the fixture. Check rights before publishing. The scripts
do not upload anything.

Use a disposable Supabase project (`betterreads-play`, 55960–55969), **not** the shared development
stack or a linked project. Start in the repository root with Docker, the repo's Supabase CLI, `web/`
dependencies, Playwright Chromium and a Regal checkout. The extra `web/app` files are imports of the
local edge functions. Do not copy `.env` or `supabase/.temp`.

```sh
STACK=/tmp/betterreads-play/stack
mkdir -p "$STACK/supabase" "$STACK/web/app"
cp -R supabase/{config.toml,functions,migrations,seed.sql,templates} "$STACK/supabase/"
cp -R web/app/{data,utils} "$STACK/web/app/"
perl -pi -e 's/5532(\d)/5596$1/g; s/^project_id = "libellus"/project_id = "betterreads-play"/' "$STACK/supabase/config.toml"
(cd "$STACK" && supabase start -x studio,logflare,vector,imgproxy)
cd web
pnpm tsx ../android/scripts/play-seed.mts
LIBELLUS_REGAL=1 REGAL_LAYER=/path/to/regal pnpm e2e:build
pnpm tsx ../android/scripts/play-stack.mts 3110
```

`play-stack.mts` runs `node e2e/serve.mjs 3110` on loopback. The e2e build uses stand-ins;
the server fills in the private stack's URL and anon key at serve time. The scripts read those
settings from the private stack directly, not the shell's Supabase defaults. Use an available
app port in both commands. In another terminal, from `web/`:

```sh
pnpm tsx ../android/scripts/store-screenshots.mts --base http://localhost:3110
pnpm tsx ../android/scripts/play-compose.mts
```

- **Seed** creates invented members, friends, notes and two buddy reads using `docs/play/seed-books.json`.
  The first 26 titles are finished picks in descending star order (ratings in quarter stars), then
  the reader excerpt. The invented shelves reuse these picks for other states, including *Stoner*
  as Home’s only current read. Home’s buddy read and Mira’s Friends entry share the same *Ubik*
  cover. The *Piranesi* buddy read belongs to the book-detail account. Dates are days before
  today (UTC). The script caches the covers in
  `/tmp/betterreads-play/covers/` and builds a public-domain excerpt of Franz Kafka’s *The Metamorphosis*
  ([Ian Johnston’s translation](https://www.kafka.org/translations/english/the-metamorphosis-transl-ian-johnston/),
  part I). Book details, the reader and Search use a separate fixture account so synced progress never adds
  a second book to Home.
- **Capture** uses `android/scripts/play-shots.mts` for routes, actions and copy. Chromium captures
  the dark app at 390 × 844, DPR 3, with service workers blocked, local search and cached covers.
  Raw screens go to `/tmp/betterreads-play/raw/`. For a UI update rebuild, restart the server and
  recapture; repeat `--only` for a subset, e.g. `--only home --only search`. The browser uses
  UTC unless `TZ` is set; keep the same calendar day as the seed to show today's streak.
  Allow 20 seconds between sign-ins to the same
  account (including signup). Reseed for fresh relative dates.
- **Compose** needs only the raw screens and local assets. Rerun it alone for framing or headline
  changes. Review `/tmp/betterreads-play/review/contact-sheet.png` and the full-size PNGs in
  `docs/play/`. The store icon is checked, never redrawn. Keep cache, raw screens, temporary
  accounts and contact sheet out of git.

Stop the server with Ctrl-C. From the private stack directory only, run `supabase stop --no-backup`
to discard its data.

### App content (Policy → App content)

- **Privacy policy**: https://betterreads.de/privacy (`web/app/legal/privacy.ts`, readable signed out).
- **Account deletion**: in the app (Profile → the gear for Settings → Delete account), by email to
  privacy@fabkho.dev (named near the top of the deletion page), and, as Google Play requires the public
  address, **https://betterreads.de/delete-account** (`web/app/pages/delete-account.vue`): that is the URL
  in the Data safety form.
- **Ads**: no ads.
- **App access**: all functionality needs an account (an invite code and a six-digit code mailed to the
  address). An invite code alone is not reusable login access, and a "ready account" still needs the
  emailed code to sign in. Before submitting for review, prepare a sign-in the reviewer can complete
  without your mailbox: create a dedicated mailbox the reviewer can open (for example a temporary mailbox
  and hand over its address and login in the App access field), get a fresh invite code for that address,
  and write the steps (sign up with the invite code, request the mailed code, read it in that mailbox,
  enter it). The first release on a track, internal testing included, can be reviewed; give the App access
  instructions whenever a release is reviewed.
- **Content rating** (IARC questionnaire): category *Reference, News, or Educational*; no violence, no
  sexual content, no gambling. Answer the user-interaction questions truthfully: members can follow
  each other, write notes with an audience (up to every signed-in member), read together in buddy reads
  and turn on a public reading page; there is reporting. Expect *Everyone / PEGI 3*; the questionnaire
  decides.
- **Target audience**: 16 and over (the privacy policy's minimum age): tick 16–17 and 18+. Not designed
  for children.
- **News app**: no. **Government app**: no. **Financial features**: none. **Health**: none.
- **Data safety**, the answers:

  | Question | Answer |
  | --- | --- |
  | Does the app collect or share any of the required user data types? | Yes |
  | Is all user data encrypted in transit? | Yes (HTTPS only) |
  | Can users request that their data is deleted? | Yes: in the app (Profile → Settings → Delete account), by email to privacy@fabkho.dev, and at https://betterreads.de/delete-account |
  | Personal info → **Email address** | Collected, not shared. Required. Purposes: *App functionality*, *Account management* |
  | Personal info → **Name** (first name) | Collected, not shared. Optional. Purpose: *App functionality* |
  | Personal info → **User IDs** (account id attached to error and performance reports while signed in) | Collected, not shared. Required. Purpose: *App functionality* |
  | Photos and videos → **Photos** (profile photo and photos attached to notes) | Collected, not shared. Optional. Purpose: *App functionality* |
  | Audio → **Voice recordings** (voice messages in buddy reads, private voice notes) | Collected, not shared with third parties (heard by the members of the buddy read or only by the member). Optional. Purpose: *App functionality* |
  | App activity → **In-app search history** (words you search for, sent to the book services) | Collected and shared with Apple (iTunes Search), Open Library and Google Books, which receive the search words (no account id or email) to answer; Google Books answers are cached on the server for up to a day, keyed by the question. Optional. Purpose: *App functionality* |
  | App activity → **Other user-generated content** (reviews, notes, messages, collections) | Collected, not shared with third parties. Optional. Purpose: *App functionality* |
  | App activity → **Other actions** (books in the Library, reading sessions with dates, progress, ratings) | Collected, not shared. Required for the app to be useful; purpose: *App functionality* |
  | App info and performance → **Crash logs** (error reports: message and stack, route pattern, app version, browser and device family) | Collected, not shared. Required. Purpose: *App functionality* |
  | App info and performance → **Diagnostics** (poor performance measurements, freezes; browser, app version, installed and online flags) | Collected, not shared. Required. Purpose: *App functionality* |
  | Everything else (location, contacts, files, device IDs, web browsing, financial, health) | Not collected |

  Notes for the form:

  - **Service providers** (processing for BetterReads, which Play does not count as sharing): Supabase
    (database, storage, auth), Cloudflare (hosting, analytics, backups), Resend (email), and Sentry when
    enabled (EU region; error reports and performance measurements, 30 days, no account id, email, IP or
    content).
  - **Book lookups and search**: Apple's iTunes Search and Open Library are asked directly by the app;
    Google Books is asked by the server with the question (no account id, name or email), and a cache of
    the answers, keyed by the question, is kept for at most a day. Play counts transmission off-device as
    collection, so In-app search history is declared; those providers are third parties, so it is also
    shared and the question never names the member.
  - **Diagnostics**: production builds send the error and performance log to the instance's Supabase table
    (`NUXT_PUBLIC_ERROR_LOG=off` stops it; kept 30 days, scrubbed before sending, account id attached while
    signed in). When `NUXT_PUBLIC_SENTRY_DSN` is set in the Cloudflare Pages Production environment, Sentry
    (EU, 30 days) also receives errors and performance traces with no account id, name, email, IP or
    content. Photo files (profile photo, note photos) and voice recordings are stored in private Supabase
    buckets; the camera (barcode scanner) reads frames on the device and sends nothing; a
    Goodreads/Hardcover import file is read on the device and only the imported books are stored. Members
    see each other's names and photos in the app (friends, buddy reads, notes) — that is the app's own
    audience, not a third-party share.
  - **Confirm on the deployed instance before submitting**: in Cloudflare Pages → `libellus` → Settings →
    Variables and Secrets → Production, check whether `NUXT_PUBLIC_SENTRY_DSN` is set and whether
    `NUXT_PUBLIC_ERROR_LOG` is `off` (unset = sending); in Supabase production confirm the `google-books`
    function is deployed and its cache purge/scheduled job runs; then adjust these answers if anything
    differs. Re-submit the Data safety form whenever these change.
