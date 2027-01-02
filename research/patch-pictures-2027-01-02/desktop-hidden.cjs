// Required before an old desktop shell starts: its windows are never shown and never take the focus.
const { app } = require('electron');
app.on('browser-window-created', (_e, win) => {
  for (const k of ['show', 'showInactive', 'focus', 'moveTop', 'maximize', 'restore']) win[k] = () => {};
  win.hide();
});
app.setAsDefaultProtocolClient = () => false;
