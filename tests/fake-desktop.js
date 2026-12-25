// A desktop shell whose disk is a Map of path -> Blob, for the tests of the
// boards folder. `append` and `tail` are left out unless a test passes them:
// the app asks whether the shell has them.

export const HOME = '/home/k/Documents/mbrd';
export const at = name => HOME + '/' + name;
export const nameOf = path => path.slice(path.lastIndexOf('/') + 1);

/** `disk.append`, refusing when the file is not the length the caller thinks. */
export const appendTo = disk => async (ref, blob, length) => {
  const was = disk.get(ref.path);
  if (was.size !== length) throw new Error('the file changed length');
  disk.set(ref.path, new Blob([was, blob]));
};

export const tailOf = disk => async (ref, length) => {
  const file = disk.get(ref.path);
  const from = Math.max(0, file.size - length);
  return { size: file.size, bytes: new Uint8Array(await file.slice(from).arrayBuffer()) };
};

export function fakeDesktop(disk, { folder = {}, files = {} } = {}) {
  /** The first free path, as desktop/boards.ts finds it. */
  const freePath = (name, self = '') => {
    for (let n = 1; ; n++) {
      const path = at(n === 1 ? name : name.replace(/\.mbrd$/, `_(${n}).mbrd`));
      if (path === self || !disk.has(path)) return path;
    }
  };
  return {
    files: {
      folder: {
        list: async () => ({
          folder: HOME,
          files: [...disk.keys()].filter(p => p.startsWith(HOME + '/'))
            .map(p => ({ name: nameOf(p), path: p, at: 1 })),
        }),
        create: async (suggested, blob) => {
          const path = freePath(suggested);
          disk.set(path, blob);
          return { name: nameOf(path), path };
        },
        rename: async (ref, suggested) => {
          if (!ref.path.startsWith(HOME + '/')) return null;
          const path = freePath(suggested, ref.path);
          if (path !== ref.path) {
            disk.set(path, disk.get(ref.path));
            disk.delete(ref.path);
          }
          return { name: nameOf(path), path };
        },
        trash: async ref => { disk.delete(ref.path); },
        reveal: async () => {},
        ...folder,
      },
      canPick: () => true,
      pickOpen: async () => { throw Object.assign(new Error('no'), { name: 'AbortError' }); },
      pickSave: async suggested => ({ name: suggested, path: at(suggested) }),
      write: async (ref, blob) => { disk.set(ref.path, blob); },
      pickImport: async () => [],
      read: async ref => new File([disk.get(ref.path)], ref.name),
      exists: async ref => disk.has(ref.path),
      ...files,
    },
    lifecycle: { onCloseRequested() {}, onOpenFiles() {}, onBack() {} },
    native: {
      canTranscode: () => false,
      firstFrame: async () => null, transcode: async () => null,
      matte: async () => null, decode: async () => null,
    },
    updates: { check: async () => {} },
    setDocument() {},
    relaunch() {},
  };
}
