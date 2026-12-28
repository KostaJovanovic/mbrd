// The example board (Help > Take the Tour), a page of pressed flowers: plain
// board.json data. Its pictures are the app's own wallpaper cut-outs, named here
// and read by commands/file.ts. The how-to is all in the tour's captions.

/** One of the app's cut-outs, `piece` as its file in img/wallpaper is called. */
const cut = (piece: string, name: string, x: number, y: number, w: number, h: number, rot = 0) => ({
  id: `ex-${piece}`, type: 'image', x, y, w, h, rot, name,
  // SAFETY: only widens null, so that the reader can fill the picture in.
  asset: null as { hash: string } | null, meta: { bare: true },
});

/** One note card, `text` in the note's Markdown-flavoured form (`# ` a title). */
const note = (id: string, x: number, y: number, w: number, h: number, text: string, tint: number) =>
  ({ id: `ex-${id}`, type: 'note', x, y, w, h, rot: 0, name: '', asset: null, meta: { text, tint } });

/** A stem's name, laid over its foot so that it sticks to it. */
const label = (id: string, x: number, text: string, tint = 2) => note(id, x, -810, 164, 60, text, tint);

const fence = (id: string, name: string, x: number, y: number, w: number, h: number, tint: number) =>
  ({ id: `ex-${id}`, type: 'fence', x, y, w, h, rot: 0, name, asset: null, meta: { tint } });

const swatch = (id: string, x: number, hex: string) =>
  ({ id: `ex-${id}`, type: 'swatch', x, y: -110, w: 112, h: 112, rot: 0, name: hex.toUpperCase(), asset: null, meta: { hex } });

/** The daisy drawn by hand: petals, eye, stem and leaf, as encodePts() (canvas/strokes.ts) writes them. */
const DAISY = [
  'sy,1m,1e uq,4q,1e uc,bn,1e sg,i8,1e re,l3,1e tf,jj,1e yn,fv,1e 14p,dd,1e 17z,e1,1e 167,hd,1e 10a,l8,1e tx,nm,1e ra,oc,1e u8,or,1e 110,qj,1e 17g,tt,1e '
  + '19m,x2,1e 16f,y5,1e 101,wb,1e ua,t7,1e ry,rr,1e t5,ub,1e vm,10h,1e wo,173,1e v7,1a6,1e s8,17n,1e po,10v,1e op,tv,1e ol,qt,1e nm,t9,1e ki,z8,1e '
  + 'g1,14l,1e ck,15w,1e cc,12k,1e fk,wu,1e ju,s4,1e lk,qc,1e ik,r3,1e bp,s9,1e 4q,ru,1e 1r,pp,1e 4p,n9,1e bt,m6,1e iw,mo,1e m1,n7,1e k3,lq,1e f8,hh,1e '
  + 'ba,c4,1e az,8o,1e ef,9g,1e jb,e3,1e my,jg,1e o7,lm,1e o0,ig,1e ob,bc,1e q6,4c,1e sy,1m,1e',
  'tq,og,1e sz,qp,1e qz,s8,1e oc,sk,1e lx,rl,1e kh,pm,1e kh,na,1e lx,lb,1e oc,kc,1e qz,ko,1e sz,m7,1e tq,og,1e sz,qp,1e',
  'q4,18g,1e qy,1jk,1e qe,1uo,1e oq,276,1e nw,2hg,1e',
  'pk,20s,1e v4,1sg,1e 13g,1ok,1e 17w,1po,1e 14k,1vs,1e xc,1zo,1e pk,21c,1e',
];

/** Its name until something is added to it, which gives it a new board's name. */
export const EXAMPLE_TITLE = 'Pressed flowers';

/** Whether a card came with the example board, moved and rewritten or not. */
export const isExampleId = (id: string) => EXAMPLE_IDS.has(id);

/** A fresh copy each time, since loadBoard() takes ownership of what it is given. */
export function exampleBoard() {
  return {
    title: EXAMPLE_TITLE,
    settings: { appearance: { whimsy: 0, palette: 'neutral', vars: {} } },
    wallpaper: { piece: 'grey-3' },
    items: [
      { id: '__title__', type: 'title', x: 0, y: 90, w: 380, h: 190, rot: 0, name: '', asset: null, meta: { locked: true } },
      // The wreath: leaves first, so the flowers lie over them.
      cut('green-9-3', 'Maidenhair fern', -370, 280, 270, 212, -50),
      cut('grey-3-2', 'Eucalyptus', 370, 290, 330, 246, 10),
      cut('grey-5-5', 'Olive', -410, -30, 270, 223, -100),
      cut('green-8-1', 'Fern', 400, -60, 300, 241, 40),
      cut('green-1-1', 'Monstera', -150, -240, 260, 211, 165),
      cut('yellow-1-2', 'Mimosa', -120, 370, 260, 233, -40),
      cut('red-5-0', 'Camellia leaf', 120, 390, 200, 128, -10),
      cut('blue-5-1', 'Cornflower', 125, -205, 190, 161, 50),
      cut('red-5-2', 'Camellia', -350, 110, 250, 247),
      cut('blue-3-2', 'Hydrangea', -270, -120, 240, 228),
      cut('white-3-2', 'Magnolia', -20, -200, 270, 194, -20),
      cut('pink-8-2', 'Protea', 240, -150, 220, 250, 20),
      cut('pink-1-7', 'Peony', 360, 90, 250, 248, 20),
      cut('black-3-2', 'Dahlia', 240, 290, 220, 216),
      cut('pink-6-2', 'Orchid', 20, 350, 210, 217, 10),
      cut('green-7-1', 'Echeveria', -230, 290, 190, 188),
      { id: 'ex-heart', type: 'sticker', x: 190, y: 180, w: 84, h: 84, rot: 12, name: 'Heart', asset: null, meta: { shape: 's-heart' } },

      fence('walk', 'In one coat pocket', -850, 60, 520, 820, 1),
      cut('orange-6-0', 'Maple leaf', -970, 290, 240, 220, -12),
      cut('orange-7-7', 'Maple leaf', -730, 320, 200, 196, 20),
      cut('yellow-3-0', 'Ginkgo leaf', -740, 105, 220, 197, 15),
      cut('brown-2-0', 'Oak leaf', -970, 70, 250, 141, -8),
      cut('brown-3-2', 'Pine cone', -1010, -120, 150, 148),
      cut('brown-2-1', 'Acorns', -800, -80, 230, 139, 10),
      cut('orange-5-6', 'Feather', -1000, -270, 150, 124, 10),
      note('october', -770, -260, 290, 120, '# October\nThe coat has been through the wash since. So has one acorn.', 1),

      fence('sill', 'Windowsill', 850, 230, 520, 480, 2),
      cut('blue-2-7', 'Lapis lazuli', 690, 320, 160, 152),
      cut('blue-2-6', 'Sea glass', 820, 370, 100, 106),
      cut('grey-2-2', 'River stone', 925, 290, 140, 144),
      cut('purple-3-3', 'Amethyst', 1040, 370, 130, 133),
      cut('pink-2-0', 'Rose quartz', 670, 110, 120, 148),
      cut('green-5-2', 'Agate', 795, 140, 140, 129),
      cut('yellow-4-3', 'Citrine', 910, 100, 120, 91),
      cut('green-6-2', 'Echeveria', 1030, 140, 150, 150),
      swatch('pink', 670, '#d59c94'),
      swatch('green', 790, '#3f6f69'),
      swatch('yellow', 910, '#b7a24f'),
      swatch('sage', 1030, '#869878'),
      note('wall', 850, -270, 320, 110, '# The hall wall\nOne of these four. Not green again.', 4),

      fence('stems', 'Stems', 0, -625, 2220, 470, 3),
      cut('black-5-0', 'Black tulip', -960, -620, 112, 349, 4),
      cut('blue-1-2', 'Sea holly', -720, -632, 280, 312, -14),
      cut('yellow-5-1', 'Forsythia', -480, -620, 205, 354, -14),
      cut('purple-5-1', 'Salvia', -240, -620, 145, 353, 3),
      cut('white-1-1', 'Magnolia branch', 0, -620, 205, 347, -6),
      cut('red-3-4', 'Winterberry', 240, -632, 240, 323, -22),
      cut('pink-12-1', 'Powder puff', 480, -620, 235, 348, -14),
      cut('purple-6-1', 'Wisteria', 720, -620, 155, 342),
      { id: 'ex-daisy', type: 'drawing', x: 960, y: -620, w: 180, h: 330, rot: 0, name: '', asset: null,
        meta: { space: [180, 330], strokes: DAISY.map(pts => ({ tool: 'pen', ink: 'ink', width: 5, pts })) } },
      label('l-tulip', -960, 'Black tulip'),
      label('l-holly', -720, 'Sea holly'),
      label('l-forsythia', -480, 'Forsythia'),
      label('l-salvia', -240, 'Salvia'),
      label('l-magnolia', 0, 'Magnolia'),
      label('l-berries', 240, 'Winterberry'),
      label('l-puff', 480, 'Powder puff'),
      label('l-wisteria', 720, 'Wisteria'),
      label('l-daisy', 960, 'Daisy, not yet', 1),
      // Listed bottom to top: a label sticks only to what is under it.
    ].map((it, i) => ({ ...it, z: it.type === 'fence' ? 0 : i + 1 })),
    connections: [
      ['ex-pink-2-0', 'ex-pink'], ['ex-green-5-2', 'ex-green'],
      ['ex-yellow-4-3', 'ex-yellow'], ['ex-green-6-2', 'ex-sage'],
    ],
    tour: [
      { cards: ['ex-red-5-2', 'ex-pink-1-7', 'ex-pink-6-2', 'ex-white-3-2'],
        caption: 'An example board, and a tour of it. Drag the empty space to move about, scroll or pinch to zoom.' },
      { cards: ['ex-orange-6-0', 'ex-orange-7-7', 'ex-yellow-3-0', 'ex-brown-2-0', 'ex-brown-3-2', 'ex-brown-2-1', 'ex-orange-5-6'],
        caption: 'Drop in pictures, video, music, PDFs or 3D models. A fence keeps things together: click its name, drag, and all of it comes.' },
      { cards: ['ex-october'],
        caption: 'Double-click a note to write in it. Right-click anything to see what else it can do.' },
      { cards: ['ex-pink-2-0', 'ex-green-5-2', 'ex-yellow-4-3', 'ex-green-6-2', 'ex-pink', 'ex-green', 'ex-yellow', 'ex-sage'],
        caption: 'Swatches hold a colour, and Join draws the lines. Look, in the menu, changes the colours of the whole board.' },
      { cards: ['ex-black-5-0', 'ex-blue-1-2', 'ex-yellow-5-1', 'ex-purple-5-1'],
        caption: 'A note or a sticker laid over a picture sticks to it. Move the tulip and its name goes along.' },
      { cards: ['ex-daisy'],
        caption: 'One is still missing. Add a picture of your own and the board is yours. On the web, save it as a file to keep a copy.' },
    ],
  };
}

// Not the title card, which every board has.
const EXAMPLE_IDS = new Set(exampleBoard().items.filter(it => it.type !== 'title').map(it => it.id));
