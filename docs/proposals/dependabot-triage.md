# Dependabot vulnerabilities: triage and recommendation

Date: 2026-12-18. Status: read-only investigation. No dependency, workflow, or application code was changed.

GitHub snapshot: 2026-12-18T10:19:51Z. The alert API returned 143 records in all states: 53 open, 84 fixed, and 6 auto-dismissed. This report triages only the 53 open records. Their severities are 41 high and 12 medium. The API uses `medium` for the 12 alerts called moderate in the request.

## Is automatic fixing set up?

Yes. Scheduled version updates and Dependabot security updates are both configured. Security updates open pull requests, but repository auto-merge is disabled.

| Layer | Evidence at the snapshot | Answer |
| --- | --- | --- |
| Scheduled version updates | `.github/dependabot.yml` schedules npm in `/web` and `/design`, plus `github-actions` in `/`, weekly on Monday. Minor and patch updates are grouped. Major updates stay outside those groups and therefore get their own PRs. | Configured and active. Recent grouped PRs include #638, #669, and #678, all merged. |
| Open-PR limits | `/web` has 5, `/design` has 3, and `github-actions` has 5 in `.github/dependabot.yml`. | No change is needed for the current empty queue. Zero Dependabot PRs were open, so these version-update limits were not exhausted. |
| Nuxt ignore | `/web` ignores `version-update:semver-minor` and `version-update:semver-major` for `nuxt`. The comment records the 4.7.1 chunk-cycle bug in issue #657 and the e2e failure in #670. | Keep the narrow ignore. Do not broaden it to patches or security updates. |
| Dependabot alerts | `docs/security/repository-hardening.md` records the setting being enabled. A live read-only `GET repos/fabkho/libellus/vulnerability-alerts` returned 2xx. | Enabled. |
| Security updates | The hardening document records `PUT automated-security-fixes` returning 204. The live repository object has `security_and_analysis.dependabot_security_updates.status = enabled`, and `GET repos/fabkho/libellus/automated-security-fixes` returned 2xx. | Enabled now, not merely recorded as enabled in October. |
| Automatic merging | The live repository object has `allow_auto_merge = false`. | GitHub auto-merge is disabled. Merging remains a separate decision. |
| Current queue | `gh pr list --author app/dependabot --state open --limit 50` returned `[]` at the snapshot. | No open Dependabot PR, including no security PR. |

The weekly cadence is producing and merging PRs. The 15 most recent Dependabot PRs in the `gh pr list --state all` sample contain 10 merged and 5 closed without merge. Examples are #638 with 14 grouped web updates, #669 with 2 grouped Actions updates, and #678 with 12 grouped web updates. Major PRs #671 and #672 were also merged. The sample contains no `/design` PR, so it does not prove a design PR every week. The list alone does not give the reason for each unmerged closure.

Security updates have also produced merged, lockfile-only PRs. The bodies of #644, #643, #642, and #647 contain Dependabot's automated-security-fix text. Their merge times are followed by the corresponding alert `fixed_at` timestamps by seconds.

| Security PR | Package and manifest | Merged at | Alert evidence |
| --- | --- | --- | --- |
| #644 | `node-forge`, `/web` | 2026-12-07T18:35:15Z | Alert 130 fixed at 18:35:26Z |
| #643 | `ws`, `/web` | 2026-12-07T18:35:41Z | Alert 128 fixed at 18:35:52Z |
| #642 | `cross-spawn`, `/web` | 2026-12-07T18:35:51Z | Alerts 126, 141, and 142 fixed at 18:36:00Z |
| #647 | `node-forge`, `/android` | 2026-12-16T18:55:22Z | Alert 110 fixed at 18:55:29Z |

PR #647 also shows that repository-level security updates can cover `/android`, even though `.github/dependabot.yml` has no scheduled `/android` entry.

### Why are 53 alerts open with security updates enabled?

The alert data gives a partial answer, not a per-alert scheduler diagnosis.

- All 53 are npm alerts and all 53 have `dependency.relationship = transitive`.
- 28 are in `web/pnpm-lock.yaml`, 21 in `android/pnpm-lock.yaml`, and 4 in `design/pnpm-lock.yaml`.
- GitHub labels 25 as `development` and 28 as `runtime`. All 28 runtime-labelled alerts are in `/web`.
- Comparing `dependency.version_requirement` with `security_vulnerability.first_patched_version.identifier`, 46 alerts need a different major version, 5 have a same-major patch, and 2 have no patched version.
- The 2 without a patch are the high-severity `extract-zip` alerts 66 and 67. The 5 with same-major patches are minimatch alerts 78, 79, and 127, plus semver alerts 150 and 151.
- Open alert creation dates run from 2026-11-05T09:42:27Z to 2026-12-16T18:55:22Z. The backlog is not only a few hours old.

Thus 48 alerts have no routine minor/patch remediation in the structured alert data: 46 cross a major and 2 have no fix. The weekly minor/patch groups do not resolve those alerts by themselves. The remaining 5 patch-sized alerts still need manual generation or scheduler troubleshooting. The read-only repository and alert endpoints do not expose Dependabot's internal job logs, per-alert PR eligibility errors, notification delivery, or the separate security-update PR limit. Those are the limits of this verification. It would be unsupported to say that every missing PR has the same cause.

## Scope and exploitability method

Every alert fact below comes from the read-only `gh api --paginate repos/fabkho/libellus/dependabot/alerts` output at the snapshot. The table uses `dependency.relationship`, `dependency.scope`, `security_vulnerability.vulnerable_version_range`, and `security_vulnerability.first_patched_version.identifier`. Alert numbers below are Dependabot alert numbers under `https://github.com/fabkho/libellus/security/dependabot/`, not issue numbers.

Two classifications need to stay separate.

1. GitHub's `development` versus `runtime` scope describes the dependency path. It does not prove that vulnerable code reaches a member or a production server.
2. Local parent traces show where the package is used. `pnpm why` in `/web` and the lockfile snapshots trace the web packages into Nuxt, Nitro, Sentry's bundler plugins, ESLint, and i18n build utilities. The Android packages sit under Bubblewrap and Google API tooling. The design packages sit under Style Dictionary.

There is no root `package.json` or root pnpm lockfile. `/web`, `/design`, and `/android` each have a package manifest and a lockfile with one `.` importer. The Android and design importers contain only devDependencies. The web importer separates runtime dependencies from devDependencies, which explains GitHub's runtime label without proving browser execution.

All 53 alerts have `reachability.verdict = disabled`. This supplies no reachable or unreachable verdict.

The web app is a static SPA with `ssr: false` in `web/nuxt.config.ts`. Targeted source searches found no direct imports of the alerted packages in app, script, e2e, performance, design, Android, root-script, or Supabase sources. No npm manifest or alert exists under `supabase/`; the edge-function checks in CI use Deno. No member-controlled archive, glob pattern, version range, or UUID output buffer was found in the local call sites examined. Parent-library internals and a generated browser bundle were not audited, so these findings limit the evidenced exposure rather than prove that vulnerable code never executes during a build.

## Triage

All rows are transitive. "Runtime label, build path" means GitHub marks the lockfile path as runtime, while the traced parents are build or release tooling rather than a demonstrated member-facing path.

| Package and manifest, all npm | Alerts | Severity | Direct or transitive | Dev or production context | Fix available from alert data | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `extract-zip` 1.7.0, `android/pnpm-lock.yaml` | 66, 67 | High, 2 | Transitive through `@bubblewrap/core` | Development only. Bubblewrap project generation and signed Android release tooling. | No `first_patched_version`; both ranges are `<= 2.0.1`. | Owner decision before the next Android regeneration or signed build. The advisories describe symlink path traversal and arbitrary file writes while processing a malicious ZIP. No member ZIP path was found, but there is no direct patch and the tooling runs with the owner's release privileges. Track a Bubblewrap release that removes or fixes the path, or explicitly accept and mitigate the tooling risk. Do not dismiss silently. |
| `tar` 7.5.24, `android/pnpm-lock.yaml` | 81, 83, 85, 89, 91, 93, 95, 111, 112, 113, 114, 115, 116, 117, 118, 145, 146 | High, 17 | Transitive through `@bubblewrap/core` | Development only. Bubblewrap tooling, not the installed TWA's web runtime. | 16 list 8.0.0; alert 114 lists 8.0.2. Target 8.0.2 or later. All cross major. | Resolve with the Bubblewrap parent update and the `extract-zip` decision. The advisories cover extraction-root escapes, PAX/header manipulation, crashes, deadlocks, and resource exhaustion. Exploitation needs a malicious archive or metadata in a path Bubblewrap actually processes. No member archive path was found. CI will not test an Android-only PR. |
| `tar` 7.5.24, `android/pnpm-lock.yaml` | 99 | Medium, 1 | Transitive through `@bubblewrap/core` | Development only. | 8.0.0; target 8.0.2 with the high alerts. Crosses major. | Include in the same Bubblewrap parent update. The advisory concerns PAX metadata-body file smuggling and needs crafted archive input. |
| `uuid` 8.3.2, `android/pnpm-lock.yaml` | 65 | Medium, 1 | Transitive through `googleapis-common` and Bubblewrap | Development only. Google API tooling used by Bubblewrap. | 11.1.1 for range `< 11.1.1`. Crosses major. | Can wait for the Google API or Bubblewrap parent update. The advisory requires `v3()`, `v5()`, or `v6()` with a caller-provided buffer and invalid bounds. No such local call was found. |
| `glob` 13.0.7, `design/pnpm-lock.yaml` | 76, 124 | Medium, 2 | Transitive through Style Dictionary and `@bundled-es-modules/glob` | Development only. Local and CI token and email generation. | 14.0.6 for both. Alert 76 has range `>= 13.0.5, <= 14.0.5`; alert 124 has `<= 14.0.5`. Crosses major. | Can wait for a Style Dictionary parent update. One advisory needs attacker-influenced ignore patterns for CPU amplification; the other needs a root or cwd containing braces plus an absolute ignore pattern. Local scripts use repository-controlled inputs. |
| `minimatch` 10.2.6, `design/pnpm-lock.yaml` | 62, 123 | Medium, 2 | Transitive through `glob` and Style Dictionary | Development only. Local and CI token and email generation. | Alert 62 lists 11.0.1; alert 123 lists 11.0.8. Target 11.0.8. Both cross major. | Resolve with the `glob` parent update. The advisories concern pattern amplification and incorrect `escape()` matching. No member-supplied pattern or access decision using these packages was found. |
| `minimatch` 11.0.5, `web/pnpm-lock.yaml` | 79 | High, 1 | Transitive through `glob` 14.0.7, Sentry bundler plugins, and `@vercel/nft` | Runtime label, build path. | 11.0.7 for range `>= 11.0.0, <= 11.0.6`. Same-major patch. Target 11.0.8 with alerts 78 and 127. | Fix now in the small web patch PR. The advisory describes quadratic compilation for long wildcard patterns. No member-pattern path was found, but the patch is small and removes the only high alert outside `tar` and `extract-zip`. |
| `minimatch` 11.0.5, `web/pnpm-lock.yaml` | 78, 127 | Medium, 2 | Transitive through `glob` 14.0.7, Sentry bundler plugins, and `@vercel/nft` | Runtime label, build path. | Both list 11.0.8. Alert 78 has range `>= 11.0.3, <= 11.0.7`; alert 127 has `>= 7.4.0, <= 11.0.7`. Same-major patches. | Fix now with alert 79. The advisories require attacker-controlled patterns for cache memory exhaustion or security-relevant incorrect escaping. Local build inputs are repository-controlled. |
| `minimatch` 10.2.6, `web/pnpm-lock.yaml` | 63 | Medium, 1 | Transitive through ESLint and through `readdir-glob`, `archiver`, and Nitro | Runtime label, build path. | 11.0.1 for range `>= 7.0.0, < 11.0.1`. Crosses major. | Can wait for the ESLint or Nitro parent update, or include it in the planned web major update. The advisory needs an attacker-controlled glob pattern for CPU and memory amplification. No such local input path was found. |
| `semver` 6.3.1 and 7.8.5, `web/pnpm-lock.yaml` | 150, 151 | Medium, 2 | Transitive through Babel for 6.3.1 and `jsonc-eslint-parser` with i18n build utilities for 7.8.5 | Runtime label, build path. | Alert 150: 6.3.2 for `>= 6.0.0, < 6.3.2`. Alert 151: 7.8.6 for `>= 7.0.0, < 7.8.6`. Same-major patches. | Fix now in the small web patch PR. The ReDoS advisory needs a crafted range string passed to a range-parsing API. No member-controlled range path was found, and trusted short package ranges are not exposed according to the advisory. |
| `tar` 7.5.24, `web/pnpm-lock.yaml` | 80, 82, 84, 86, 88, 90, 92, 94, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 144, 147, 148 | High, 21 | Transitive through `@mapbox/node-pre-gyp`, `@vercel/nft`, Nitro, and Nuxt | Runtime label, build path. No direct app import or member archive path was found. | 20 list 8.0.0; alert 134 lists 8.0.2. Target 8.0.2 or later. All cross major. | Schedule a dedicated parent-update PR now. The advisories include extraction-root escapes, a Windows postinstall RCE scenario, archive parser differentials, crashes, and memory or CPU exhaustion. A malicious archive or metadata must reach the relevant parent path. The runtime label and potential build-machine impact justify priority, but this is not evidence of a member-facing exploit. Prefer a Nitro, NFT, or node-pre-gyp parent release that permits tar 8 over a blind override. |
| `tar` 7.5.24, `web/pnpm-lock.yaml` | 98 | Medium, 1 | Transitive through the same Nitro and node-pre-gyp path | Runtime label, build path. | 8.0.0; target 8.0.2 with the high alerts. Crosses major. | Include in the same web `tar` parent update. The advisory concerns crafted PAX metadata-body file smuggling. |

The table accounts for all 53 open alerts. Across both manifests, 40 `tar` alerts can use 8.0.2 as a common target because every listed vulnerable range ends below 8.0.0 or 8.0.2. This is a target derived from the alert ranges, not a claim about the latest release or compatibility with every parent.

## Recommendation

### Fix now

1. Open one small `/web` patch PR for alerts 78, 79, 127, 150, and 151. Use `minimatch` 11.0.8 for the installed 11.0.5 line, `semver` 6.3.2 for 6.3.1, and `semver` 7.8.6 for 7.8.5. Alert 79 lists 11.0.7 as its first patch, but 11.0.8 is also outside its vulnerable range and covers the other two minimatch alerts. Inspect the lockfile diff so the unrelated installed minimatch 10.2.6 line is not accidentally changed. Run the normal web CI jobs. If Dependabot does not generate this PR after the owner refreshes security updates, investigate that scheduler path rather than disabling alerts.
2. Open a separate `/web` major-parent PR for the 22 `tar` alerts, targeting tar 8.0.2 or later through `@vercel/nft`, Nitro, Nuxt, or `@mapbox/node-pre-gyp`. Do not hide this in the weekly minor/patch group. Run the web build, Vitest, and the full e2e flows before merging. An override to tar 8 without a compatible parent release needs an explicit owner decision and upstream compatibility review.
3. Decide the Android tooling risk before the next regeneration or signed build. Check for a Bubblewrap parent release that updates or removes `extract-zip`, moves `tar` to 8.0.2 or later, and updates the `googleapis-common` UUID path. Alerts 66 and 67 have no listed patch, so a parent change or explicit risk acceptance is required. A dependency-only Android PR receives no CI run under the current path filters. The owner must run `android/scripts/regenerate.sh`, review the generated diff, and perform the debug or release build appropriate to the change.

### Can wait for planned parent updates

- The 4 `/design` alerts can wait for a Style Dictionary update that permits `glob` 14.0.6 and `minimatch` 11.0.8. They are medium severity, development-only, and tied to repository-controlled token and email inputs. Run `pnpm tokens:check` and `pnpm emails:check` in the update PR.
- Web minimatch alert 63 can wait for the ESLint or Nitro parent update. It is medium severity and needs attacker-controlled patterns. It can join the web major-parent PR if that update already moves the relevant parent.
- Android UUID alert 65 can wait for the Google API or Bubblewrap parent update unless the owner's review finds a caller-provided buffer with externally influenced bounds.

These are context-based priorities, not dismissals. If a parent audit finds member-controlled input or a production execution path, raise the priority.

### Automation settings

- Keep Dependabot alerts and security updates enabled. The live setting and earlier merged security PRs show that the automation works. Do not enable repository auto-merge for the major parent updates.
- Keep the current weekly groups and open-PR limits of 5 for web, 3 for design, and 5 for Actions. They are producing merged PRs, and zero open PRs means the present backlog is not a version-update limit backlog.
- Keep major updates as separate PRs. The current 46 cross-major alerts need parent review and targeted checks, not a large grouped minor/patch PR.
- Keep the Nuxt minor and major ignore narrowly scoped to the recorded issue #657 compatibility problem. Do not broaden the ignore to patches or security fixes. If a Nuxt security fix requires an ignored minor or major, make that an explicit owner exception with e2e evidence.
- Do not add `/android` to scheduled version updates yet. First assign the manual regeneration and APK build check that its PRs need. The owner can later add a dedicated Android group with a small PR limit. Repository-level security updates already reach Android, as #647 shows.
- Ask the owner to check security-update notifications, the separate security-update open-PR limit, and Dependabot scheduler errors in GitHub Settings. Those values were not available in the read-only API evidence gathered here. The empty queue alone does not show what that separate limit is.

### What CI catches, and what it does not

- A `/web` lockfile PR matches the `web` and `stack` filters. CI runs the web data-layer Vitest job and the static job's `pnpm install --frozen-lockfile && pnpm build`, followed by service-worker and manifest checks. A normal PR does not run user flows. Add the `full-e2e` label for the tar or other build-major update. The reusable `e2e.yml` installs with the frozen lockfile, builds the static app, and runs the Playwright user flows in WebKit at iPhone size. Flows also run manually and before release.
- A `/design` lockfile PR matches the `tokens` filter. CI runs `pnpm tokens:check` and `pnpm emails:check` with the frozen lockfile.
- An Android-only PR matches `android/**` in `paths-ignore`, so it starts no CI run. Regeneration, generated-diff review, and an Android build are manual gates.
- `.github/workflows/ci.yml` states that no job is a required check, and skipped jobs count as passed downstream. The reviewer must confirm that the relevant job actually ran. This matters more for a major dependency PR than for a docs change.

## Decisions for the owner

1. For `extract-zip` alerts 66 and 67, accept and document the Android tooling risk with mitigations, or prioritize a Bubblewrap replacement or parent fix before the next signed build. There is no patched version in the alert data.
2. Approve parent-major updates for web `tar`, and decide whether a pnpm override is acceptable if no compatible parent release exists. Parent updates are the default recommendation.
3. Decide who performs and records the manual Android regeneration and build check, and whether scheduled Android version PRs should exist after that check is assigned.
4. Decide whether web build-major PRs should always carry `full-e2e`, and whether the relevant CI jobs should become required checks. Current automation does not require them.
5. Refresh or troubleshoot security-update generation for the 5 same-major patch alerts if a small manual patch PR is not preferred. The available read-only evidence cannot identify why those PRs are absent.

## Evidence commands

All GitHub commands were read-only.

```sh
gh api --paginate 'repos/fabkho/libellus/dependabot/alerts?per_page=100'
gh pr list --repo fabkho/libellus --author app/dependabot --state open --limit 50
gh pr list --repo fabkho/libellus --author app/dependabot --state all --limit 15
gh api repos/fabkho/libellus
gh api repos/fabkho/libellus/vulnerability-alerts
gh api repos/fabkho/libellus/automated-security-fixes
```

Local evidence came from `.github/dependabot.yml`, `.github/workflows/ci.yml`, `.github/workflows/e2e.yml`, `docs/security/repository-hardening.md`, the three package manifests and pnpm lockfiles, `web/nuxt.config.ts`, `docs/ANDROID.md`, targeted source searches, and read-only `pnpm --dir web why` parent traces. No secret values or environment files were read or printed. No hosted Supabase project, deployed application, or production data was read or changed.
