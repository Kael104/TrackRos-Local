# Project rules

## Git and GitHub

- Create and edit files locally only. Never run `git push`, and never upload files to GitHub any other way (`gh repo` sync, the contents API, opening a pull request). The user pushes manually.
- Commit only when the user asks.
- The issue tracker is still on GitHub. This rule is about the repo's code and files, not about working with issues.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues at Kael104/TrackRos-Local, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
