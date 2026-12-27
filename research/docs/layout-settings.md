# Responsive Layout Settings

Desktop and Mobile share board content, but each layout owns its geometry,
arrangement, and settings. Switching layouts saves the current profile before
activating the other one.

These values cross the layout boundary:

- the named palette and its color tokens;
- whether the palette is automatic/photo-derived;
- whimsy;
- the dark theme;
- typography; and
- installed custom fonts.

Radius, grid settings, scale, units, HUD visibility, spacing, and arrangement
remain local to the selected layout. Grid strength, grid weight and panel width
have no control any more: a value an older board stored for one is dropped when
it is read (`RETIRED_VARS`, `ui/look.ts`), except the Feed's own fixed grid
(`MOBILE_APPEARANCE_VARS`). The `mobileColumns` setting is stored only as a meaningful choice in the Mobile
profile and defaults to 6. Paper and its
controls are Desktop-only; Mobile always uses `paper: ""`, the same value
`DEFAULT_SETTINGS` and the None option carry. `setSetting()` refuses
`paper`, `paperLandscape` and `paperResize` outright while Mobile is active,
and the panel takes those controls down. The refusal is the guarantee,
the hiding is only the manners.

## Spacing

Both layouts have one, and they mean the same thing (the gap left between two
neighbouring cards), but they are spent differently. Desktop's is handed to
`arrange()` and so is a rule for the next import or Rearrange; nothing moves
until one of those happens. Mobile's is added to the lattice seam on all four
sides of every card and to the room each one claims in the column, so moving it
repacks the board there and then (`repackMobileBoard()`).

Mobile's default is **0**, and a Mobile profile derived from a Desktop-shaped
file is forced to 0 on the way in. That is a migration, not a rule: top-level
`settings` describes Desktop, so without it every older board would open on a
phone with Desktop's 12px gap it was never saved with. A file that carries its
own `layouts.mobile.settings.spacing` keeps it.

## Arrangement

The two layouts read from different catalogues, because they are answering
different questions. Desktop picks a **shape** (`ARRANGEMENTS`: spiral, grid
rings, masonry, free, scatter) and, apart from it, what the cards go into it
**by** (`settings.arrangeBy`, an id from `SORTS`, `''` for nothing). Mobile packs
a column and throws every computed position away, so the only thing left to choose
is the **order** the packer meets things in: `MOBILE_ARRANGEMENTS`, which holds
the same sorts under the same ids, and `fit`, `free`, `name` and `shuffle`.

What each sort does to a Desktop shape:

- `colour`: a round shape becomes a colour wheel, each hue in its own slice and
  the greys at the heart; masonry runs left to right like a rainbow.
- `light`, `date`, `added`, `filesize`: one shape, filled in that order, which is
  from the middle out in a round one. `date` is the day a photo was taken, else
  its file's date. `added` is the order the board keeps its cards in, so it needs
  nothing stored.
- `type`, `tag`: one block per kind, each in the shape, side by side. Inside a
  fence there is no room for that, so there they are only an order.

`free` and `scatter` have no order to fill, so `arrangedBy()` (`state.ts`) answers
`''` for them and the menu greys the choice. The stored one is kept.

A picture's colour and a photo's day are read the first time something is
arranged by them (`ui/card-facts.ts`) and then kept on the card, as `meta.tone`
and `meta.taken`. An import that lands before its colours are read is laid out as
if it had none; the next Rearrange puts it right.

Shape and sort were one list once. A Desktop `type`, `tag` or `date` out of an
older file is read as a shape and a sort (`splitArrangement()`): grid rings by
type, grid rings by tag, masonry by date. Anything stored for
Mobile that is not an order there is read through `mobileArrangement()`: `scatter` becomes `shuffle`, and
the three that are pure geometry (spiral, grid rings, masonry) become `fit`,
which is also what every board written before the split carries. Nothing is
rewritten on load; the stored id stays whatever it was until the user picks
something.

New `.mbrd` data stores responsive layouts as objects:

```json
{
  "layouts": {
    "desktop": {
      "items": [],
      "settings": { "gridStep": 64, "snap": false },
      "arrangement": "spiral"
    },
    "mobile": {
      "items": [],
      "settings": { "gridStep": 64, "snap": true, "mobileColumns": 8 },
      "arrangement": "grid"
    }
  }
}
```

The top-level `settings`, `arrangement`, and `items` fields continue to describe
Desktop for older readers. The loader also accepts the earlier responsive
schema where `layouts.desktop` and `layouts.mobile` were item arrays.
