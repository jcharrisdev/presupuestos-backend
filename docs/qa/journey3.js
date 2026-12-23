const L = require('./lib');
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  // Escritorio
  let { b, p } = await L.open(1280, 800);
  await L.skipTutorial(p); await p.waitForTimeout(2000);
  await L.shot(p, 'j3_desktop'); 
  await b.close();
  // Sesión vencida → login
  ({ b, p } = await L.open(390, 844));
  await L.skipTutorial(p); await p.waitForTimeout(1500);
  await p.route('http://localhost:3100/**', r => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Sesión no válida","code":"AUTH_REQUIRED"}' }));
  await p.mouse.click(190, 800 - 0); // pestaña Estado (recarga datos)
  await p.mouse.click(145, 800); await p.waitForTimeout(3500);
  const t = (await L.texts(p)).join('\n');
  await L.shot(p, 'j3_sesion_vencida');
  ok(/Continuar con Google/.test(t), 'sesión vencida (401) → pantalla de inicio de sesión, sin quedarse colgado');
  await b.close();
  // Sin conexión
  ({ b, p } = await L.open(390, 844));
  await L.skipTutorial(p); await p.waitForTimeout(1500);
  await p.context().setOffline(true);
  await p.mouse.click(145, 800); await p.waitForTimeout(4000);
  await L.shot(p, 'j3_offline');
  const t2 = (await L.texts(p)).join('\n');
  ok(!/Exception|TypeError/.test(t2), 'sin conexión no muestra errores técnicos crudos');
  console.log(t2.split('\n').slice(0,12));
  await b.close();
})();
