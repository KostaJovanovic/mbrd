# Fixer A

"Fails without" = the same test was run against the code of HEAD and failed. "Edge" = headless, my own bundle.

U1 | fixed: several lines pasted into a screenplay are read as Fountain, in the place they land (new pasteFountain) | ui/editor/fountain.ts, ui/editor/view.ts | tests/editor-fountain.test.js | Node (the function is new, so the test cannot run without it); the real clipboard not tried
U2 | fixed: Escape taken at keydown in Edit picture and the cut-out editor, `cancel` kept for Back | ui/darkroom.ts, ui/cut-editor.ts | tests-browser/imports.spec.js, fails without | Edge, Edit picture; the cut-out editor only read
U3 | fixed: an edited item keeps its own spaces, a new one takes its neighbours' | ui/editor/markdown.ts, model.ts | tests/editor-model.test.js, fails without | Node
U4 | fixed: a fence under an item is its own raw block; a heading, quote or rule straight under an item is no longer swallowed either | ui/editor/markdown.ts | tests/editor-model.test.js, fails without | Node
U5 | fixed: part of one block copies as its words | ui/editor/model.ts, view.ts | tests/editor-model.test.js, fails without | Node
U6 | fixed | ui/feed.ts | none in the suite | Edge: tile kept the new words before, shows the old ones now
U7 | fixed: ins, moveTo, sdt, smartTag | ui/documents.ts | none in the suite | Edge, made-up .docx
U8 | fixed: "The rest of this table is too large to show here." | ui/documents.ts | tests/documents.test.js, fails without | Node, Edge
U9 | fixed | ui/board-actions.ts | none | read
U10 | fixed | ui/color-picker.ts | none | read
U11 | fixed: 40 cards kept, not 400 | ui/capture.ts | none | read, memory not measured
U12 | fixed | ui/editor/fountain.ts | tests/editor-fountain.test.js, fails without | Node
U13 | fixed: 64 characters each side of the caret | ui/editor/view.ts | none | read
U14 | fixed: one run after another | ui/fonts.ts | none | read
U15 | fixed | ui/documents.ts | none in the suite | Edge, made-up .docx, .odt, .pptx
U17 | fixed | ui/feed.ts | none | read
U18 | fixed, `emptyDoc` left (a test uses it) | capture, collage, colour-vision, cutout-box, dialog, inventory, editor/model | none | typecheck
V18 | fixed | ui/web-update.ts | tests/web-update.test.js (new), fails without | Node
V19 | fixed: renaming a tagged song is an undo step; the playing bar and the Feed follow | ui/playlist.ts, ui/nowplaying.ts | none | read
V20 | fixed | ui/playlist.ts | none | read
V21 | fixed in open(), so the desktop menu's Find is held too | ui/search.ts | none in the suite | Edge
V23a | fixed | ui/tour-edit.ts | tests-browser/menus.spec.js, fails without | Edge
V24 | fixed | ui/tour.ts | none | read
V25 | fixed: a note whose board was swapped while it was encoded is offered with "Add it here", not dropped | ui/voice-note.ts | none | read
V26 | fixed | ui/markdown.ts | tests/markdown.test.js, fails without | Node
V27 | fixed | ui/markdown.ts | tests/markdown.test.js, fails without | Node
V28 | fixed: a failed save says so and offers "Copy its text"; a file that cannot be read says so | ui/viewer.ts | none | read
V30 | true. Bounded, not ended: 200 KB of `*a ` 21.8 -> 3.2 s, of `![a](` 39.7 -> 2.3 s | ui/markdown.ts | none | timed in Node
N17 | fixed | ui/pigments.ts | none | typecheck
T3, T4, T5, T6 | trimmed | tests/settings-panel, wallpaper, teardown, appearance | - | pass
