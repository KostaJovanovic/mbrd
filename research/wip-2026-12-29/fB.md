# Fixer B

`ID | fixed / not true / left, why | files | test | how it was checked`

D1 | fixed: a .md nobody edited is skipped on reading, board.json's words and style stand | storage/mbrd.ts, mbrd-format.md | mbrd.test.js, 2 new for 4 old ones that asserted the added "# " | the old tests passed on the old answer, so the new ones fail on it
C5 | fixed: an unrecorded change of place reaches a past board only where the card still stood at the old place, all of it or nothing (also in the step that added the card, which the verdict did not name). Format unchanged | timeline.ts | timeline-drift.test.js, 2 new, first one seen failing | Node
N1 | fixed | storage/session.ts | session-file.test.js, new, seen failing | Node
C1 | fixed: after a trip only cards whose place changed are asked again what they are stuck to and fenced by, not on Mobile | timeline.ts, layout.ts | state-sticky.test.js, 2 new, seen failing | Node
C4 | fixed: Undo and Redo stand down on a history that does not match, and it is saved as `foreign` so a reopen does not make it good. NARROWER than the verdict: only when the board has a card the steps never saw. Written for every stale board it would lock old boards with an optimised picture for good (today one save heals them) | timeline.ts, state.ts, mbrd-format.md | timeline.test.js, 2 new, seen failing | Node
C6 | fixed: the signature leaves out peaks, was, wasCover; the old one is accepted too. An older build opening a new file with audio peaks shows its Timeline locked until it saves | timeline.ts, mbrd-format.md | timeline.test.js, 3 new, seen failing | Node, through pack and unpack
D10 | fixed: four at a time, over 16 MB digested one at a time; one failure stops the rest | storage/cloud/sync.ts | sync.test.js, new | Node
N5, N13 | fixed (N13: mimeFor is imported from assets.ts) | storage/cloud/sync.ts, storage/mbrd.ts, storage/transfer.ts | - | typecheck
D6 | fixed: a dropped file is held as its bytes until the board is saved. Web: then read from the browser's store. Apps: then the file on the disk again, and if it has gone, its bytes are read back from the board's own file when a pack or an upload needs them. No room for the copy: the file itself, as before. Files the shell hands over are bytes already and are not copied | storage/assets.ts, session.ts, storage.ts, mbrd.ts, cloud/sync.ts, bytes.ts, platform/electron.ts (one line) | assets, session, board-swap (deleted before and after the save), 3 new, the last two seen failing | Node and headless Edge (own bundle, real profile): 205 MB .mp4, private memory without the GPU process. Browser process 55-62 MB before; while held 269 MB (old build: 62); after the save 58-60 (old: 58). Highest total 697-739 MB against 604-625. Then file deleted + New: old build keeps the board (refused), new one opens an empty board. NOT on a phone, none connected. A card of the apps already saved can still draw blank once its file is deleted, until a reopen or a save that needs the bytes
C3 | fixed | trash.ts | trash-purge.test.js, new, seen failing | Node
D3 | fixed: a tab files over a row only when no other tab filed that board since and the slot is not another tab's with that board. Untouched: nothing filed. Edited: filed as a board of its own, with the words takeSlot already uses | storage/storage.ts, session.ts | two-tabs.test.js, 2 new, seen failing | Node
D4 | fixed | storage/library.ts | library.test.js, new, seen failing | Node
D14 | fixed: a board (or level) opened during the run ends it before the rewrite, and before each still and thumbnail; toast "Optimize stopped, because another board was opened" | optimize/optimize.ts, optimize/ui.ts | optimize-empty.test.js, new | Node
D15 | fixed: the animation bit | optimize/picture.ts | picture.test.js | Node
D17 | fixed for the first half (the history is rewritten and the bytes freed). Left: "no originals" for a HEIC or RAW behind a picture, a wider delete nobody asked for | optimize/ui.ts | optimize-dialog.test.js, new | Node
D20 | done: the four removal tests run runOptimize() | - | optimize-empty.test.js | Node
D21 | done: fill.ts and optimize.ts use lanes() | import/fill.ts, optimize/optimize.ts | held-photos, optimize-empty | Node
D8 = N7 | fixed: forgotten at the first match and at the next press in the window. A drop back with no press between is still taken for the drag, once | import/outside.ts, import/drop.ts | desktop-outside.test.js | Node, not in the app
D2 | fixed: the reader takes the last end record whose directory ends right at it, and only with none the old search. Reading only, nothing written differently | storage/zip.ts | zip-append.test.js, new, seen failing with the old search | Node, cut at every 7th byte
D5 | fixed: board.json goes to Drive, and is filed as the shared copy, without was and wasCover, in inner boards too; combine() does not count them as an edit. A board pushed by an older version keeps the names until its device sends it again | storage/storage.ts, mbrd.ts, combine.ts | cloud-board, combine, 2 new, seen failing | Node, no real Drive
D7 | fixed: heal() marks the board as changed, so the found bytes are written | import/drop.ts | replace-file, seen failing | Node
D9 | fixed: a folder inside a drop is asked about at its whole size and counts in the budget; one unreadable file is named in "Which?" and the rest of the folder comes in. The 60 MB "Large file" notice still looks at loose files only | import/drop.ts | drop-cap, 2 new, seen failing | Node
D11 | fixed: New board keeps the cut-outs of the other boards; "Clear everything" still clears them, and the cache has its own size limit | storage/session.ts | none (one line gone) | reading
D12 | fixed: names first, then page one alone; all pages only when page one is a spacer | import/packages.ts | packages, seen failing | Node
D13 | fixed for ZIP: a folder card unpacks only what is under it. TAR was cheap already; gz, 7z and RAR still unpack whole | import/archive.ts, unpack.ts | archive, seen failing | Node
D16 | fixed: a Draco or meshopt model says it is compressed | mesh.ts | mesh, seen failing | Node
D18 | fixed: each effect's colour is worked out once | mesh/collada.ts | mesh-limits, seen failing (3.8 s, now under 0.1 s) | Node
D19 | fixed: only the degree + 1 rows that matter | mesh/brep.ts | mesh-limits, seen failing | Node
D22 | fixed, both halves. FBX was true: a shape shared by several models was drawn once. Copies count in the same size limit | mesh.ts, mesh/fbx.ts | mesh, mesh-formats, seen failing | Node
N4 | fixed another way: the row remembers when its file was written (`written`), so the old date stays, which a test already asked for | storage/library.ts, storage.ts | transfer, seen failing | Node with a pretend disk
N6 | fixed: the TV's time is left out of the print, in inner boards too | storage/transfer.ts | transfer, seen failing | Node
N10 | fixed: shellWords() in util.ts, used by both | util.ts, storage/storage.ts, platform/electron.ts (small edit outside my files) | none | typecheck, platform and oauth tests
