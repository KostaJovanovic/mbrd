# Brief for the ten auditors, third pass, 29 December 2026

**You read. You change no source file, make no commit, start no other agent.**

- Read the FROZEN COPY at `J:\cache\temp\mbrd-snap` (commit 64dd2ee0). Three other agents are
  fixing the real tree at `J:\Projekti\mbrd` right now, so do not read code there.
- Your only output is your notes file, `J:\Projekti\mbrd\research\wip-2026-12-29\aN.md`
  (N is your number). Write each finding there as soon as you have it: work that is only in
  your head is lost if you are stopped.
- Scripts and temp files: `J:\cache\temp\audit3-N`. Never C:. `node` runs `.ts` directly.
  Do not run the whole test suite, no installs, no browser, no network, no phone.
- If the shell mangles output, use the Read, Grep and Glob tools.

## How

1. Read every file in your area IN FULL, not by search. For each function ask: what input,
   order of events, empty or huge value, failed await, board switch in the middle, undo,
   save and reopen, second window or phone breaks this? Follow callers and callees out of your
   area: the last passes found most real faults BETWEEN files.
2. Look for: work lost or changed; wrong results; things that stop working until a reload;
   races and stale state after an `await`; leaks (listeners, blob URLs, timers); security
   (untrusted file, link, AI app); accessibility faults a keyboard or screen reader meets;
   slowness that grows with the number of cards; dead code; the same helper written twice;
   comments that say something untrue; risky code no test reaches.
3. PROVE each bug: run a small Node script against the frozen copy where that is possible,
   else quote the exact lines and the steps a person takes. Try to disprove it: look for the
   guard elsewhere, the comment that says it is meant. Drop what you cannot stand behind.
   A short list of true findings is worth more than a long one. No style remarks, no
   "consider", no missing features.
4. ONLY AFTER your own reading, search `J:\cache\temp\mbrd-snap\research\slop-audit-2026-12-29.md`
   (and `slop-audit-2026-12-25.md`) for each finding. Drop what is already there. If you think
   a verdict there is wrong, say so with proof.

The module headers and `CLAUDE.md` state decisions of the maintainer (looks, words, no sound,
one gesture pipeline, ceilings that ask). Those are not findings.

## Form of a finding

`### AN-1 | bug / security / slow / a11y / dead / dup / comment / test | high, medium, low | ran or read`
then: file:line, what a person does and what goes wrong, the proof, the smallest fix, and
how sure you are. Plain short English. Never use the word "corpus".

End the file with: files read in full, files not reached, and what you checked and dropped.
Your final reply to me: at most 15 lines, the finding titles with their severity, and the coverage.
