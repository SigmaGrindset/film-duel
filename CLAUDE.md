# Film Duel

A personal film app. The design is in `docs/superpowers/specs/` and the build plan in `docs/superpowers/plans/`.

## Git

- Never commit straight to `main`. Each plan step or fix gets its own branch and PR, merged before the next step starts, because the steps build on each other.
- Commit messages: one short line, no body.
- PR descriptions: 1 to 3 short bullets on what changed. No headings, no wall of text.
- No Claude credit lines: no `Co-Authored-By` in commits, no "Generated with Claude Code" in PRs.
- This repo is public. Before pushing, check that the changes hold no keys, email addresses or private data. Commit with the no-reply address already set in this repo's git config.
- GitHub Actions runs lint, type checks and tests on every PR. Task 1 adds the workflow.
- Claude merges its own PRs once the review is done and the checks pass:
  `gh pr merge --squash --delete-branch --author-email 71848533+SigmaGrindset@users.noreply.github.com`
- Wait for the owner's answer before merging Task 2 (the 50 suggestions) and Task 6 (the first screens).
- Push only branches by name. Never use `git push --mirror` or `--all`: T3 Code keeps private snapshots of the work in this repo's local refs.
