'use strict';

// Pruebas de propiedad: las rutas de Ventas y Servicios no deben dejar que un
// usuario lea o cambie cobros, pedidos o trabajos de otro usuario por su id.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');

function tramo(desde, hasta) {
  const start = source.indexOf(desde);
  const end = source.indexOf(hasta, start);
  assert.ok(start >= 0 && end > start, `No se encontró el tramo que empieza en ${desde}`);
  return source.slice(start, end);
}

// Base de datos falsa: el dueño de todo es "duena@ejemplo.com".
// Cualquier SELECT de propiedad con otro usuario no devuelve filas.
function crearDb() {
  const consultas = [];
  const db = {
    async execute(sql, params = []) {
      const p = Array.from(params);
      consultas.push({ sql, params: p });
      if (/^\s*SELECT/i.test(sql)) {
        const pideOtro = p.some(v => typeof v === 'string' && v.includes('@') && v !== 'duena@ejemplo.com');
        if (pideOtro) return [[]];
        return [[{ id: 1, monto_total: 100, calendario_evento_id: 9, total_recibido: 0, total_pct: 0 }]];
      }
      return [{ affectedRows: 1, insertId: 5 }];
    },
    async getConnection() {
      return {
        execute: db.execute,
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
      };
    },
  };
  return { db, consultas };
}

function montar(codigo, db) {
  const rutas = {};
  const registrar = metodo => (ruta, handler) => { rutas[`${metodo} ${ruta}`] = handler; };
  vm.runInNewContext(codigo, {
    app: { get: registrar('GET'), post: registrar('POST'), put: registrar('PUT'), delete: registrar('DELETE') },
    db,
    console,
  });
  return async (clave, req) => {
    let status = 200;
    let body;
    const res = {
      status(v) { status = v; return res; },
      json(v) { body = v; return res; },
    };
    await rutas[clave]({ params: {}, query: {}, body: {}, ...req }, res);
    return { status, body };
  };
}

const escrituras = consultas => consultas.filter(c => /^\s*(UPDATE|DELETE|INSERT)/i.test(c.sql));

test('PUT /cobros/:id/cobrar rechaza un cobro ajeno y no toca el calendario', async () => {
  const { db, consultas } = crearDb();
  const llamar = montar(tramo("app.put('/cobros/:id/cobrar',", "app.delete('/cobros/:id',"), db);
  const r = await llamar('PUT /cobros/:id/cobrar', {
    params: { id: '3' }, body: { monto_cobrado: 20, firebase_uid: 'intruso@ejemplo.com' },
  });
  assert.equal(r.status, 404);
  assert.equal(escrituras(consultas).length, 0);
});

test('PUT /cobros/:id/cobrar del dueño marca el evento filtrando por su usuario', async () => {
  const { db, consultas } = crearDb();
  const llamar = montar(tramo("app.put('/cobros/:id/cobrar',", "app.delete('/cobros/:id',"), db);
  const r = await llamar('PUT /cobros/:id/cobrar', {
    params: { id: '3' }, body: { monto_cobrado: 20, firebase_uid: 'duena@ejemplo.com' },
  });
  assert.equal(r.status, 200);
  const evento = consultas.find(c => /UPDATE calendario_eventos/.test(c.sql));
  assert.ok(evento && /firebase_uid = \?/.test(evento.sql));
  assert.deepEqual(evento.params, [9, 'duena@ejemplo.com']);
});

test('DELETE /cobros/:id rechaza un cobro ajeno y no borra su evento', async () => {
  const { db, consultas } = crearDb();
  const llamar = montar(tramo("app.delete('/cobros/:id',", '// MÓDULO: MULTI-PRESUPUESTO POR VENTA'), db);
  const r = await llamar('DELETE /cobros/:id', {
    params: { id: '3' }, query: { firebase_uid: 'intruso@ejemplo.com' },
  });
  assert.equal(r.status, 404);
  assert.equal(escrituras(consultas).length, 0);
});

test('POST /cobros/:id/items rechaza agregar productos al pedido de otro', async () => {
  const { db, consultas } = crearDb();
  const llamar = montar(tramo("app.post('/cobros/:id/items',", "app.delete('/pedido-items/:id',"), db);
  const r = await llamar('POST /cobros/:id/items', {
    params: { id: '3' },
    body: { variante_id: 4, cantidad: 1, precio_unitario: 0, firebase_uid: 'intruso@ejemplo.com' },
  });
  assert.equal(r.status, 404);
  assert.equal(escrituras(consultas).length, 0);
});

test('POST /produccion/:id/items rechaza una producción ajena', async () => {
  const { db, consultas } = crearDb();
  const llamar = montar(tramo("app.post('/produccion/:id/items',", "app.delete('/produccion/items/:id',"), db);
  const r = await llamar('POST /produccion/:id/items', {
    params: { id: '2' },
    body: { nombre: 'Harina', cantidad: 1, precio_unitario: 2, firebase_uid: 'intruso@ejemplo.com' },
  });
  assert.equal(r.status, 404);
  assert.equal(escrituras(consultas).length, 0);
});

test('Las rutas hijas de /jobs/:id rechazan trabajos ajenos sin escribir nada', async () => {
  const codigo = tramo('async function jobDelUsuario(', '// GET /jobs/:id/financial-summary');
  const casos = [
    ['POST /jobs/:id/team-members', { body: { nombre: 'Ana', tipo_compensacion: 'fijo', monto_acordado: 10 } }],
    ['DELETE /jobs/:id/team-members/:mid', { params: { mid: '8' } }],
    ['POST /jobs/:id/customer-payments', { body: { monto: 50 } }],
    ['DELETE /jobs/:id/customer-payments/:pid', { params: { pid: '8' } }],
    ['POST /jobs/:id/expenses', { body: { descripcion: 'Gasolina', monto: 5 } }],
    ['DELETE /jobs/:id/expenses/:eid', { params: { eid: '8' } }],
    ['POST /jobs/:id/team-member-payments', { body: { team_member_id: 8, monto: 5 } }],
  ];
  for (const [clave, extra] of casos) {
    const { db, consultas } = crearDb();
    const llamar = montar(codigo, db);
    const uid = 'intruso@ejemplo.com';
    const r = await llamar(clave, {
      params: { id: '1', ...(extra.params || {}) },
      body: { firebase_uid: uid, ...(extra.body || {}) },
      query: { firebase_uid: uid },
    });
    assert.equal(r.status, 404, `${clave} debería responder 404`);
    assert.equal(escrituras(consultas).length, 0, `${clave} no debería escribir`);
  }
});

test('Las rutas hijas de /jobs/:id siguen funcionando para el dueño', async () => {
  const codigo = tramo('async function jobDelUsuario(', '// GET /jobs/:id/financial-summary');
  const { db } = crearDb();
  const llamar = montar(codigo, db);
  const uid = 'duena@ejemplo.com';
  const r = await llamar('POST /jobs/:id/expenses', {
    params: { id: '1' }, body: { firebase_uid: uid, descripcion: 'Gasolina', monto: 5 },
  });
  assert.equal(r.status, 201);
});
