const L = require('./lib');
const B = 'http://localhost:3100', U = 'qa.local@example.com';
const api = async (path, opts={}) => (await fetch(B+path, { ...opts, headers: { 'Content-Type':'application/json', Authorization:'Bearer dev:'+U } })).json();
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  await L.reset();
  let { b, p } = await L.open();
  // 1. Onboarding
  await L.skipTutorial(p);
  await L.type(p, '1500');
  await p.getByRole('button', { name: /Quincenal/ }).first().click();
  await p.getByRole('button', { name: 'Continuar' }).first().click(); await p.waitForTimeout(2000);
  await p.getByRole('button', { name: /Alquiler/ }).first().click(); await p.waitForTimeout(1000);
  await L.type(p, '400');
  await p.getByRole('button', { name: 'Agregar' }).first().click(); await p.waitForTimeout(1500);
  await p.getByRole('button', { name: /Configuración rápida/ }).first().click(); await p.waitForTimeout(2500);
  await p.getByRole('button', { name: /Comenzar a controlar/ }).first().click(); await p.waitForTimeout(6000);
  let t = (await L.texts(p)).join('\n');
  ok(/COMPROMISOS DEL MES/.test(t), 'onboarding termina en el mes cargado (no en error)');
  // 2. Resumen estimado
  await p.mouse.click(48, 78); await p.waitForTimeout(2000);
  t = (await L.texts(p)).join('\n');
  ok(/Disponible tras pagos \(estimado\)/.test(t) && /aún no cobrado/.test(t), 'ingreso esperado se muestra como estimado, no como cobrado');
  // 3. Gasto pequeño
  await p.mouse.click(346, 720); await p.waitForTimeout(1500);
  await p.mouse.click(190, 328); await p.keyboard.type('Almuerzo', {delay:30});
  await p.mouse.click(190, 390); await p.keyboard.type('8.50', {delay:30});
  await p.getByRole('button', { name: /Guardar gasto/ }).first().click(); await p.waitForTimeout(3500);
  t = (await L.texts(p)).join('\n');
  const mes = await api('/user/meses/2026/12');
  ok(Number(mes.resumen.gastos_pagados) === 8.5 && Number(mes.resumen.disponible_real) === 1491.5, `gasto de 8.50 baja el disponible real (pagados=${mes.resumen.gastos_pagados}, disponible=${mes.resumen.disponible_real})`);
  await L.shot(p, 'j1_tras_gasto');
  // 4. Deuda con descuento directo (alta por API) + recarga
  const d = await fetch(B+'/deudas', { method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer dev:'+U}, body: JSON.stringify({ nombre:'Préstamo carro', tipo:'auto', monto_total:6000, monto_pendiente:5000, tasa_interes:12, pago_minimo:200, dia_pago:10, dia_pago_2:25, descuento_directo:1 })}).then(r=>r.json());
  await b.close();
  ({ b, p } = await L.open());
  await L.skipTutorial(p); await p.waitForTimeout(1500);
  await p.mouse.click(48, 78); await p.waitForTimeout(2500);
  t = (await L.texts(p)).join('\n');
  ok(/Hoy corresponde el descuento de Préstamo carro/.test(t), 'aparece la pregunta "¿ya te lo cobraron?"');
  await L.shot(p, 'j1_pregunta_cobro');
  await p.getByRole('button', { name: /Todavía no/ }).first().click(); await p.waitForTimeout(2500);
  t = (await L.texts(p)).join('\n');
  ok(!/Hoy corresponde el descuento/.test(t), '"Todavía no" oculta la pregunta');
  await b.close();
  ({ b, p } = await L.open()); await L.skipTutorial(p); await p.waitForTimeout(1500);
  await p.mouse.click(48, 78); await p.waitForTimeout(2500);
  t = (await L.texts(p)).join('\n');
  ok(!/Hoy corresponde el descuento/.test(t), 'tras recargar sigue oculta (pospuesta 12 h)');
  // simular que pasaron 12 h
  require('child_process').execSync(`mysql -uroot salarying_dev -e "update deudas set cobro_pospuesto_hasta = NOW() - INTERVAL 1 DAY where id=${d.id}"`);
  await b.close();
  ({ b, p } = await L.open()); await L.skipTutorial(p); await p.waitForTimeout(1500);
  await p.mouse.click(48, 78); await p.waitForTimeout(2500);
  t = (await L.texts(p)).join('\n');
  ok(/Hoy corresponde el descuento de Préstamo carro/.test(t), 'pasadas 12 h vuelve a preguntar');
  await p.getByRole('button', { name: /Sí, ya lo cobraron/ }).first().click(); await p.waitForTimeout(3000);
  await L.shot(p, 'j1_tras_confirmar');
  const deudas = await api('/deudas');
  const saldo = Number(deudas.deudas[0].monto_pendiente);
  ok(saldo === 4925, `confirmar baja el saldo (5000 → ${saldo}: 25 interés, 75 capital)`);
  const mes2 = await api('/user/meses/2026/12');
  ok(Number(mes2.resumen.disponible_real) === 1491.5, `el disponible NO baja otra vez por una deuda ya descontada del neto (${mes2.resumen.disponible_real})`);
  t = (await L.texts(p)).join('\n');
  ok(!/Hoy corresponde el descuento/.test(t), 'tras confirmar desaparece la pregunta');
  await b.close();
})();
