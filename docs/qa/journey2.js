const L = require('./lib');
const B = 'http://localhost:3100', U = 'qa.local@example.com';
const api = async (path, opts={}) => (await fetch(B+path, { ...opts, headers: { 'Content-Type':'application/json', Authorization:'Bearer dev:'+U } })).json();
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  // La cuenta qa.local ya tiene datos del journey1 (ingreso, alquiler, gasto, deuda)
  const antes = await api('/user/reiniciar-datos/vista-previa');
  console.log('filas antes:', antes.total);
  const { b, p } = await L.open();
  await L.skipTutorial(p); await p.waitForTimeout(1500);
  await p.mouse.click(330, 800); await p.waitForTimeout(2000);   // Más
  await p.getByRole('button', { name: /Empezar de cero/ }).first().scrollIntoViewIfNeeded().catch(()=>{});
  await L.shot(p, 'j2_mas');
  await p.getByRole('button', { name: /Empezar de cero/ }).first().click(); await p.waitForTimeout(2500);
  await L.shot(p, 'j2_dialogo');
  let t = (await L.texts(p)).join('\n');
  ok(/Se borrarán \d+ registros/.test(t), 'el diálogo dice cuántos registros se borrarán');
  const del = p.getByRole('button', { name: /Borrar todo/ }).first();
  ok(await del.isDisabled(), 'el botón Borrar está deshabilitado hasta escribir la frase');
  await L.type(p, 'BORRAR MIS DATOS');
  await del.click(); await p.waitForTimeout(5000);
  const despues = await api('/user/reiniciar-datos/vista-previa');
  ok(despues.total === 0, `cuenta vacía tras reiniciar (${despues.total} filas)`);
  await L.shot(p, 'j2_tras_reiniciar');
  t = (await L.texts(p)).join('\n');
  ok(/¿Cuánto recibes al mes\?|Bienvenido|Paso 1/.test(t), 'vuelve al inicio del onboarding como usuario nuevo');
  // deshacer por API (el snackbar dura 10 s)
  const r = await api('/user/restaurar-respaldo', { method:'POST', body: JSON.stringify({}) });
  const rest = await api('/user/reiniciar-datos/vista-previa');
  ok(r.ok && rest.total === antes.total, `restaurar devuelve las mismas ${antes.total} filas (${rest.total})`);
  await b.close();
})();
