# Agent rules

## Plan folder

Talk through the change first. Then write `plans/<slug>.md`. Then build. Do not start implementation before that plan file exists.

## Measurable gate

This repo has no CI workflow and no test script yet, so it has no measurable gate. Stop and report that before calling a change done. Name the check you used to verify the change in the PR.

## Done

From rstack `AGENTS.md` at [9ea894f](https://github.com/michaelshimeles/rstack/commit/9ea894f3f56600d39de2f00a842f1e804a081ed7). A task that ships is done only when every applicable item is true. If an item fails, fix it and check again. Do not claim success before then.

- [ ] Changes stay limited to the assigned task, on your own branch, not `main`.
- [ ] The applicable checks for this repo pass, and pass again after the rebase onto the latest `origin/main`.
- [ ] Changed runtime behavior has evidence: the failure recorded before the fix and the success after it. Documentation changes have content-check results: changed instructions inspected, runnable examples and links verified.
- [ ] Evidence is assembled into before/after pairs (`/before-and-after` screenshots, or output pairs for CLI changes) or content-check results.
- [ ] The PR body explains what changed, how it was tested (every claim backed by evidence), before/after proof, and any risks or follow-up work.
- [ ] `/unslop` ran over the text you wrote for people: commit messages, the PR title and body, doc edits, code comments, and the closing reply.
- [ ] For code or executable workflow changes, or when requested, `/greploop` reached 5/5 with zero unresolved actionable Greptile findings on the current commit. Or it stopped at the iteration cap, a review timeout, or an unavailable integration, and you reported the actual score and the remaining work without raising the cap.
- [ ] The PR is not merged unless someone explicitly asked for it.
- [ ] The closing reply presents the PR URL.
