# Contributing

BetterReads is a personal project that a few people use every day, and the repository is public: issues
and pull requests are welcome from anyone (a pull request from a fork needs the owner's approval before CI runs, and
CI for forks runs without secrets). An issue is a bug, something
that reads wrong, a step in [docs/SETUP.md](docs/SETUP.md) that no longer matches the
dashboards. Pull requests are welcome for bugs, docs and small improvements; for a new feature,
please open an issue first and wait for a yes, since the app deliberately does one loop and stays
small (SPEC.md, "Non-goals").

## Issue tracking

Public GitHub Issues stay open for reports from external contributors. Work owned by the project
(owner tasks, internal notes, member feedback and anything that involves private context) lives in
Linear team **ENG**, which is workspace-private (see
[docs/OPERATIONS.md, Issue tracking (Linear)](docs/OPERATIONS.md#issue-tracking-linear)).
External contributors do not need Linear access and can report bugs and feature requests on GitHub
as before.

When a pull request addresses a Linear issue, put the magic word in the pull request body on its own
line: `Fixes ENG-123` closes the issue on merge; `Refs ENG-123` links it without closing but may
still trigger configured state transitions; `Related to ENG-123` is relation-only. For a relation-only
or sensitive pull request, omit the `ENG-N` ID from the public branch name, title and commits and use
only the explicit body relation, or link the pull request from Linear only. Public `ENG-N` references
belong only on sanitized, explicitly safe engineering issues.

Do not put member identities, private feedback, email addresses or secrets into public GitHub
issues, pull requests or comments, and never copy them into Linear either. Leave member feedback in
the owner inbox where it already lives.

Working on the code:

- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) runs it locally; [web/AGENTS.md](web/AGENTS.md) has the
  rules the code follows (layers, tokens only, every string in `i18n/locales/en.json`, a
  `data-testid` on every control); [CONTEXT.md](CONTEXT.md) the words for things.
- Rules live in the database: a change to them comes with a migration and pgTAP tests
  (`supabase/tests/`). A change to the data layer comes with Vitest tests against the local stack, a
  change a member can see with its entry in [docs/parity.md](docs/parity.md), and with a Playwright flow
  only if it is on a critical path (docs/TESTING.md, "Which flows"; everything else is a Vitest or pgTAP
  test).
- Commits are [conventional](https://www.conventionalcommits.org) (`fix(search): …`), one concern
  each, with a body that says why in full sentences.
- CI runs what your change touches (docs/TESTING.md, "CI: what runs when"); it has to be green.

Security problems: not in an issue, please — see [SECURITY.md](SECURITY.md).
