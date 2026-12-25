# Zoomed-out cards as pictures of themselves

**Status: built, and filmed on the S22+ on 2026-12-25.** With the scale bar fix and new cards held
until a pinch out pauses (33adef76), a pinch from 80% to 12% went from 37 to 81-90 fps. The maintainer compared every card type both ways
and chose to change **text files only** (txt, Markdown, code, tables): they show the real card,
smaller, at every zoom, with no pictures made. Every other type keeps its label. Commit 4cc69ebc on
`text-zoom`. Still open: cards lose their shadow at the 40% line,
which belongs to the other brief. The rest of this file is the brief as it was. This is a brief for a new Claude session, to be done
before `research/quality-levels-and-phone-zoom-2026-12-25.md`, by a different session.

## What the maintainer wants

In their words: "i dont like the LOD look of almost any cards. why not render them at a few
distances and use pictures instead? then on card resize or something rerender again?"

So: a card seen from far away should look like that card, only smaller. Not like a label.

## What happens today

Three looks, by zoom (`css/item-chrome.css`, "The index rung"):

| Zoom | On screen |
|---|---|
| 40% and up (55% on a phone) | The real card |
| 40% to 10% | Text, link, file and similar cards turn into a label: kind, line, name. Photos lose their caption |
| Under 10% | No text at all |

`_rungs()` in `canvas/viewport.ts` switches them with classes on `#world`; `farZoom()` is the
threshold; `.far-head` is the label, built in `canvas/item-dom.ts`. 10% is the furthest the
board zooms out.

## Before building

1. **Take pictures of every card type at 100%, 40%, 25% and 10%**, as they are now and as the
   real card simply scaled down. Show them side by side and ask which types to change:
   "almost any" is not "all".
2. **Raise the one real trade.** Today a text card's name can be read at 20%. A true picture
   of the card at that size cannot. Ask whether the name should stay in some form.
3. **Try the simplest version first:** keep showing the real card and drop the label. If that
   is fast enough on a phone, no pictures are needed. Measure it, do not guess.

## If it is pictures

- One picture **per card**, at two or three sizes, used as the zoom crosses into each size. Not
  one picture of the whole board: that was tried (`canvas/miniature.ts`), flickered badly and was
  removed.
- **Make it again when what the card looks like changes**: resize, edit, crop, a finished model
  or cover, and also theme, whimsy, palette, fonts and corner settings.
- **Never swap in the middle of a gesture**, and never show an empty card while a picture is being
  made: keep the real card until its picture is ready and decoded.
- A selected card, one being edited, and one playing stay real.
- **Memory is what breaks phones here.** For 161 cards, sharp pictures took 126 MB and small ones
  14 MB. Set a budget and drop the least recently seen.
- `captureCards()` in `ui/capture.ts` already turns cards into pictures. Known limits: it works that
  way only in Chromium, took about 4 seconds for 56 cards on a phone, and photos came out flat or
  blurred there. Firefox and Safari need an answer too.
- `canvas/` may not import from `ui/`, so the capture has to be injected (see `CLAUDE.md`).
- Keep pictures out of the `.mbrd` file. They are a cache.
- Shadows, selection rings and connection lines are drawn separately and stay as they are.

## Done when

- Zooming slowly through each threshold, no card visibly jumps to another look. Show it as film
  frames, on a PC and on the phone, not as a claim.
- Every card type has been looked at in light and dark, and at all three whimsy settings.
- Resize and edit a card, zoom out, and the picture is right.
- Zoom is no slower and no more flickery than before on the S22+. How to film it, and the rules for
  using the phone safely, are in the other brief.
- The maintainer has seen it and said yes.

Work on a branch of its own, in a worktree, from `look-experiment`. Commit with
`save.bat quick-commit`. Never push.
