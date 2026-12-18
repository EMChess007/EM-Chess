Fix this bug: $ARGUMENTS. Reproduce with a test first, fix, run related tests + tsc, PR. < 1 hour. Report per CLAUDE.md.

CI (K14, CHECKLIST.md): run ALL the related tests locally first, push, open the PR, and as the LAST step `gh pr edit <n> --add-label e2e` (that starts the eight
emulators once). Never rerun a job, never start a workflow by hand (nightly included) unless the user asks, never wait on or poll CI.
