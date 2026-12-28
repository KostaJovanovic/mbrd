// The two bridges chrome/preload.ts exposes: mbrdChrome for the title bar, and
// mbrdPanel for an open menu. Types only, shared by the preload, both pages and
// menu.ts, which are separate bundles with no scope between them.

export interface WinState {
  maximized: boolean;
  fullScreen: boolean;
  focused: boolean;
}

/** What the page's update box says (web/assets/js/ui/update-box.ts), and the
 *  bar's Update button while that box is closed; a press on the button opens
 *  the box. `available`: a newer version this copy can install, and a press
 *  downloads it, then installs it. `downloading` counts `progress` from 0 to 1.
 *  `installing`: the app is closing into the new version. `manual`: this copy
 *  cannot replace itself (macOS, a portable copy), and the box leads to the
 *  download page. `failed`: a press tries again. `checking`, `current`,
 *  `absent` (a newer version is out, with no file for this system yet) and
 *  `dev` answer Help > Check for updates, and pass. */
export type UpdateState =
  'available' | 'downloading' | 'installing' | 'manual' | 'failed' | 'checking' | 'current' | 'absent' | 'dev';

export interface UpdateOffer {
  state: UpdateState;
  /** The version on offer, or '' for an answer about none. */
  version: string;
  /** How much has downloaded, from 0 to 1, while `downloading`. */
  progress?: number;
  /** The whole sentence the word stands for: the box's text, the button's tooltip. */
  note: string;
}

/** What the bar names: the board's title, and whether it has unsaved work. */
export interface Subject {
  title: string;
  dirty: boolean;
}

export interface MenuEntry {
  id: string;
  label: string;
  /** An Electron accelerator string, or '' for none. */
  accel: string;
  /** Ticked. */
  on: boolean;
}

export interface MenuSeparator {
  separator: true;
}

export type MenuItem = MenuEntry | MenuSeparator;

/** One top-level menu, as plain data. A click comes back as an entry's id. */
export interface MenuModel {
  id: string;
  label: string;
  items: MenuItem[];
}

export interface Point {
  x: number;
  y: number;
}

export interface ChromeBridge {
  platform: string;
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
  menuModel(): Promise<MenuModel[]>;
  /** Drop a menu under a title, at the title's box in the bar's own coordinates. */
  openMenu(id: string, x: number, y: number, click: boolean): void;
  closeMenu(): void;
  /** The pointer came onto a title, or left it. */
  overMenu(over: boolean): void;
  onState(fn: (state: WinState) => void): void;
  onSubject(fn: (subject: Subject) => void): void;
  onMenuClosed(fn: () => void): void;
  /** The update to offer, or null for no button. */
  onUpdate(fn: (offer: UpdateOffer | null) => void): void;
  /** The Update button was pressed. */
  update(): void;
  /** The bar's measured height, in its own CSS pixels. */
  height(px: number): void;
  ready(): void;
}

/** A menu to draw. */
export interface MenuOpen {
  menu: MenuModel;
  at: Point;
}

export interface PanelBridge {
  platform: string;
  onMenu(fn: (open: MenuOpen) => void): void;
  /** The window is in its place: show the menu. */
  onShown(fn: () => void): void;
  /** The pointer came onto the panel, or left it. */
  over(over: boolean): void;
  /** The window is about to hide: draw nothing, then say so with blanked(). */
  onBlank(fn: () => void): void;
  blanked(): void;
  size(w: number, h: number, at: Point): void;
  run(id: string): void;
  close(): void;
}
