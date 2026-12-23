const test = require('node:test');
const assert = require('node:assert');
const { crearMiddleware, resolveEmail, assertConfigSegura, _clearCache, allowedClientIds } = require('../lib/auth');

const WEB = allowedClientIds({})[0];
const okFetch = (info) => async () => ({ ok: true, json: async () => info });
const badFetch = async () => ({ ok: false, json: async () => ({}) });

function run(mw, { headers = {}, query = {}, body = {}, path = '/user/x', method = 'GET' }) {
  return new Promise((resolve) => {
    const req = { headers, query, body, path, method, ip: '1.2.3.4' };
    const res = {
      status(c) { this.code = c; return this; },
      json(j) { resolve({ code: this.code, json: j, req }); },
    };
    mw(req, res, () => resolve({ code: 200, req }));
  });
}

test('sin token → 401', async () => {
  _clearCache();
  const r = await run(crearMiddleware({ fetch: badFetch }), {});
  assert.strictEqual(r.code, 401);
});

test('token inválido para Google → 401', async () => {
  _clearCache();
  const r = await run(crearMiddleware({ fetch: badFetch }), { headers: { authorization: 'Bearer abc' } });
  assert.strictEqual(r.code, 401);
});

test('token válido: fija firebase_uid con el email verificado', async () => {
  _clearCache();
  const f = okFetch({ email: 'Ana@Gmail.com', email_verified: 'true', aud: WEB, expires_in: '3000' });
  const r = await run(crearMiddleware({ fetch: f }), { headers: { authorization: 'Bearer tok1' } });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.req.query.firebase_uid, 'ana@gmail.com');
  assert.strictEqual(r.req.body.firebase_uid, 'ana@gmail.com');
});

test('firebase_uid de OTRA persona → 403 (aislamiento entre usuarios)', async () => {
  _clearCache();
  const f = okFetch({ email: 'ana@gmail.com', email_verified: true, aud: WEB, expires_in: '3000' });
  const mw = crearMiddleware({ fetch: f });
  const q = await run(mw, { headers: { authorization: 'Bearer tok2' }, query: { firebase_uid: 'victima@gmail.com' } });
  assert.strictEqual(q.code, 403);
  const b = await run(mw, { headers: { authorization: 'Bearer tok2' }, body: { firebase_uid: 'victima@gmail.com' } });
  assert.strictEqual(b.code, 403);
});

test('email sin verificar o audiencia ajena → rechazado', async () => {
  _clearCache();
  const sinVerificar = okFetch({ email: 'a@b.com', email_verified: 'false', aud: WEB });
  assert.strictEqual(await resolveEmail('t3', { fetch: sinVerificar }), null);
  _clearCache();
  const otraApp = okFetch({ email: 'a@b.com', email_verified: 'true', aud: 'otra-app.apps.googleusercontent.com' });
  assert.strictEqual(await resolveEmail('t4', { fetch: otraApp }), null);
});

test('rutas públicas y /logs no exigen sesión de usuario', async () => {
  const mw = crearMiddleware({ fetch: badFetch });
  assert.strictEqual((await run(mw, { path: '/' })).code, 200);
  assert.strictEqual((await run(mw, { path: '/logs' })).code, 200);
});

test('bypass dev solo con AUTH_DEV_BYPASS=1', async () => {
  assert.strictEqual(await resolveEmail('dev:x@y.com', { env: {} }), null);
  assert.strictEqual(await resolveEmail('dev:x@y.com', { env: { AUTH_DEV_BYPASS: '1' } }), 'x@y.com');
  assert.throws(() => assertConfigSegura({ AUTH_DEV_BYPASS: '1', NODE_ENV: 'production' }));
  assert.throws(() => assertConfigSegura({ AUTH_DEV_BYPASS: '1', RENDER: 'true' }));
  assert.doesNotThrow(() => assertConfigSegura({}));
});

test('el resultado se cachea: segunda verificación no vuelve a llamar a Google', async () => {
  _clearCache();
  let n = 0;
  const f = async () => { n++; return { ok: true, json: async () => ({ email: 'a@b.com', email_verified: 'true', aud: WEB, expires_in: '3000' }) }; };
  await resolveEmail('t5', { fetch: f });
  await resolveEmail('t5', { fetch: f });
  assert.strictEqual(n, 1);
});
