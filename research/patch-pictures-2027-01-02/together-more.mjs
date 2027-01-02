// The second half of together.mjs, once everybody is in: Ana's cursor and selection, then two people in one note.
export default async ({ host, guests: [ana, marko], peek, shotOf }) => {
  for (let i = 0; i < 2; i++) { await host.locator('button:visible', { hasText: 'Deny' }).first().click(); await host.waitForTimeout(700); }
  const at = (page, test) => page.evaluate(t => {
    const it = window.mbrd.board.items.find(i => new RegExp(t, 'i').test(`${i.name} ${i.meta?.text ?? ''}`)), r = document.querySelector(`[data-id="${it.id}"]`).getBoundingClientRect();
    return { id: it.id, x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
  }, test);
  console.log(await host.evaluate(() => window.mbrd.board.items.map(i => `${i.type}:${i.name}`).join(', ').slice(0, 900)));
  const fern = { x: 440, y: 190 };
  await ana.mouse.click(fern.x, fern.y); await ana.waitForTimeout(300); await ana.mouse.move(510, 400, { steps: 6 });
  await marko.mouse.move(820, 330, { steps: 6 });
  await host.waitForTimeout(700); await peek(host, 'cursors');
  await shotOf(host, 'v1.1-together', { x: 640, y: 290, w: 760 });
  const note = await at(host, 'October');
  for (const p of [host, ana, marko]) { await p.evaluate(id => { void window.mbrd.cmds.editNote(id); }, note.id); await p.waitForTimeout(1200); }
  await ana.keyboard.press('Control+Home'); for (let i = 0; i < 4; i++) await ana.keyboard.press('ArrowRight');
  await peek(marko, 'marko0'); await marko.locator('#compose [contenteditable], #compose textarea, [contenteditable]:visible').first().click(); await marko.keyboard.press('Control+End'); await marko.keyboard.type(' And a leaf.', { delay: 40 }); await peek(marko, 'marko');
  await host.waitForTimeout(900); await peek(host, 'typing');
  await shotOf(host, 'v1.1-typing', { x: 640, y: 380, w: 640 });
};
