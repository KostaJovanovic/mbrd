# Brief for the three fixers, 29 December 2026

You fix findings of `J:\Projekti\mbrd\research\slop-audit-2026-12-29.md` in the real tree,
`J:\Projekti\mbrd`. For each ID read its full note AND its line in "The sceptic's verdicts".
**Where the verdict corrects the fix, follow the verdict.** IDs it calls WRONG or refuted
(U16, V8, N18) are not to be done.

- Order: lost or changed work first, then the other bugs, then dead code and tests.
- Check the fault yourself before you change anything. If it is not true, or the fix is
  not safe, do not force it: write that down and go on.
- Smallest change that fully fixes the cause. Search every caller of what you touch. No new
  features, options or refactors. Match the code around it. Comments short, WHY only.
- Every fix of lost or changed work gets one test in the existing suite that FAILS without
  the fix (see it fail). Smaller bugs get one where the logic can be tested in Node. Extend the
  test file that is there; use `tests/helpers.js`.
- Two other fixers work in the same folder at the same time. Stay in your files. If a
  fix truly needs a line in another area, make only that small Edit, re-read just before,
  and note it. Never `git stash`, `checkout`, `reset`, `restore` or `clean`. **Do not commit,
  do not run save.bat, do not run `npm run build`**: I do that at the end.
- Edit with the Edit tool. Never touch generated files (list in CLAUDE.md) or `patch-notes.md`.
- Run the test files you touch while working. At the end: `npm run typecheck` and
  `npm run lint` (in PowerShell), and `npm test` once. A failure in another fixer's half-done
  file is theirs: say so, do not fix it.
- Browser checks: headless only, `openApp()` from `tools/shot.mjs`. It serves the built bundle,
  so to see your change bundle into `J:\cache\temp\fix-<letter>\` or skip it and say "not
  checked in a browser". Never the user's mouse, keyboard or window, never a real Drive account.
- Temp files in `J:\cache\temp\fix-<letter>`. Never C:. No installs. Start no other agent.
- Never the word "corpus". No change of looks or of words on screen beyond what a fix needs;
  new words are short and plain, like those around them.

After EACH fix add a line to `J:\Projekti\mbrd\research\wip-2026-12-29\f<letter>.md`:
`ID | fixed / not true / left, why | files | test | how it was checked`.
Final reply: at most 20 lines. What is fixed, what is left and why, any change to the
`.mbrd` format or the service worker, and the results of the checks.
