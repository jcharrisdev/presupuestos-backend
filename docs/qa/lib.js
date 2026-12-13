const { chromium } = require('playwright');
exports.open = async (w=390,h=844, email) => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on('request', r => { if (process.env.REQLOG && r.url().includes('3100')) console.log('REQ', r.method(), r.url().replace('http://localhost:3100','').slice(0,100)); });
  p.on('pageerror', e => console.log('PAGEERROR', e.message.slice(0,200)));
  p.on('response', r => { if (r.status() >= 400 && r.url().includes('3100')) console.log('HTTP', r.status(), r.request().method(), r.url().replace('http://localhost:3100','').slice(0,120)); });
  await p.goto('http://localhost:8080/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(5000);
  await p.evaluate(() => { const e = document.querySelector('flt-semantics-placeholder'); if (e) e.click(); });
  await p.waitForTimeout(1500);
  return { b, p };
};
exports.texts = async (p) => p.evaluate(() => [...document.querySelectorAll('flt-semantics')].map(e => (e.getAttribute('aria-label') || e.innerText || '').trim()).filter(Boolean));
exports.shot = (p, n) => p.screenshot({ path: `shots/${n}.png` });
exports.reset = async (email='qa.local@example.com') => {
  const r = await fetch('http://localhost:3100/user/reiniciar-datos', { method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer dev:'+email}, body: JSON.stringify({confirmacion:'BORRAR MIS DATOS'})});
  return r.json();
};
exports.type = async (p, text, idx=0) => {
  const loc = idx === 0 ? p.getByRole('textbox').last() : p.getByRole('textbox').nth(idx);
  await loc.click({ force: true });
  await p.waitForTimeout(300);
  await p.keyboard.press('Control+A');
  await p.keyboard.type(text, { delay: 30 });
  await p.waitForTimeout(300);
};
exports.skipTutorial = async (p) => {
  const b = p.getByRole('button', { name: 'Saltar' }).first();
  if (await b.count()) { await b.click(); await p.waitForTimeout(2500); }
};
