![The word mbrd in white over a bed of colourful flowers](web/assets/img/og.jpg)

# mbrd

A free, infinite mood board. Drop in pictures, video, sound, notes, links,
colours or any other file, and put them wherever you like.

**[Open it in your browser](https://mbrd.valjdakosta.com/)** or
**[get the app](https://github.com/KostaJovanovic/mbrd/releases/latest)** for
Windows, macOS, Linux and Android.

![A board with photos, a video, a sound, links, a PDF, a 3D lamp, a font and a palette](.github/readme/first-board.jpg)

## What it does

- **Takes almost any file.** Photos (HEIC and camera RAW too), video, music,
  PDFs, Office files, fonts and twelve kinds of 3D model. What it can't draw
  still gets a card with its name and kind.
- **Keeps things together.** Fence cards in, join them with lines, stick notes
  on them, or put a whole board inside another.
- **Tidies up when asked.** Arrange, align, or nudge apart what overlaps.
- **Remembers how you got there.** The Timeline keeps your steps and plays the
  board back.
- **Looks how you want.** From scrapbook to Swiss print, light or dark, with
  colours taken from your own pictures.
- **Works with other apps.** Opens PureRef boards and Obsidian canvases. Saves
  as an image, PDF, SVG or Obsidian canvas.

Press `?` in the app for the keyboard shortcuts, or `S` to search every command.

**Drop a pile of files, then put them in order.**

![Eighteen files, photos and a video and a PDF among them, land on a board, scatter, then line up in a grid](.github/readme/dropped-files.gif)

**Every change is a step on the Timeline.** Press Play to watch the board build
itself, or drag back to any moment.

![A board is played back from its first card to its finished look, then the playhead is dragged back and forth](.github/readme/board-timeline.gif)

**One board, from scrapbook to Swiss print, by day and by night.**

![The same board changes from calm to a strict grid to a scrapbook with blue stones at the sides, then goes dark](.github/readme/board-looks.gif)

| ![A light green board of flower photos, a video, a list and a 3D jug, with crystals at the sides](.github/readme/flower-board.jpg) | ![A black board of night skies, buildings, a YouTube and a Spotify card and a 3D knot, with sharp corners](.github/readme/dark-board.jpg) |
| --- | --- |

**There is always more room.**

<img src=".github/readme/zooming-out.gif" width="880" alt="Zooming out from one photo to a board of more than two hundred cards">

**And you can write in flowers.** [Collage letters](https://mbrd.valjdakosta.com/collage)
makes a word out of flowers, leaves or stones.

![The words flowers, autumn and stones, each made of what it says](.github/readme/collage.gif)

## Your boards are yours

There is no account, no tracking and no server of ours. A board is one `.mbrd`
file with everything inside it. Rename it to `.zip` and you can read it without
mbrd. [The format is open](research/docs/mbrd-format.md) for anyone to use.

In the apps, boards are files in `Documents/mbrd`, and the desktop app can use
another folder (Settings > Boards folder). In the browser they stay in
the browser's storage, and clearing that deletes them, so save the ones you care
about to a file.

mbrd works offline. It goes online for updates, for a YouTube or Spotify card
you play, for a converter if you ask it to preview a video your browser can't
read, and for Google Drive if you connect it to share or sync a board.
[The privacy page](https://mbrd.valjdakosta.com/privacy) has the details.

## Run it yourself

You need Python 3 and nothing else:

```bash
git clone https://github.com/KostaJovanovic/mbrd.git
cd mbrd
python tools/serve.py
```

Then open http://localhost:6273. To change the code, start with
[CONTRIBUTING.md](.github/CONTRIBUTING.md) and
[how it is put together](research/docs/architecture.md).

Found a bug? [Open an issue](https://github.com/KostaJovanovic/mbrd/issues).

## Why it exists

> One day I went to take a nap, and as I closed my eyes, a vision of this app
> appeared. I knew I had to do it, but only after sleeping a bit first.
> Originally made because I wanted one place (that isn't just my phone's
> gallery) to keep all ideas for a project I had.

[valjdakosta](https://valjdakosta.com)

## Licence

[GPL-3.0-or-later](LICENSE). Fonts, icons and other borrowed parts are listed in
[THIRD-PARTY.md](.github/THIRD-PARTY.md). The photos on the boards above are from
[Unsplash](https://unsplash.com), and the jellyfish and lavender videos from Wikimedia
Commons.
