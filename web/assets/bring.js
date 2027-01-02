// bring.html's script: drops the saved copy of the app, so the newest one answers
// mbrd.app (ui/moving.ts). Only the app's own files are in these caches; the boards
// are in IndexedDB, which this never touches.

try {
  for (const name of await caches.keys()) await caches.delete(name);
} catch (err) {
  console.warn('[mbrd] the saved copy stays:', err);
}
location.replace('./#bring');
