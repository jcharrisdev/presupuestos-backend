const test = require('node:test');
const assert = require('node:assert');
const { planear, condicion, ordenBorrado } = require('../lib/reset_usuario');

const sch = {
  columnas: {
    user_income: ['id', 'firebase_uid'],
    productos: ['id', 'firebase_uid'],
    variantes_producto: ['id', 'producto_id'],
    recetas: ['id', 'variante_id'],
    gustitos: ['id', 'user_id', 'budget_id'],
    server_logs: ['id', 'firebase_uid'],
    user_settings: ['firebase_uid'],
    shared_expenses: ['id', 'firebase_uid'],
    tabla_huerfana: ['id', 'x'],
  },
  fks: [
    { t: 'variantes_producto', c: 'producto_id', rt: 'productos', rc: 'id' },
    { t: 'recetas', c: 'variante_id', rt: 'variantes_producto', rc: 'id' },
  ],
};

test('descubre tablas directas, hijas por FK y nunca toca logs/ajustes/compartidas', () => {
  const p = planear(sch);
  const nombres = [...p.resuelto.keys()].sort();
  assert.deepStrictEqual(nombres, ['gustitos', 'productos', 'recetas', 'user_income', 'variantes_producto']);
  assert.deepStrictEqual(p.sinDueno, ['tabla_huerfana']);
});

test('la condición de una nieta encadena hasta el propietario y parametriza el uid', () => {
  const p = planear(sch);
  const c = condicion(p, 'recetas', 'a@b.com');
  assert.match(c.sql, /recetas.*variante_id.*IN.*variantes_producto.*producto_id.*IN.*productos.*firebase_uid/s);
  assert.deepStrictEqual(c.params, ['a@b.com']);
  assert.ok(!c.sql.includes('a@b.com'), 'el uid nunca va concatenado en el SQL');
});

test('orden de borrado: hijas antes que padres', () => {
  const o = ordenBorrado(planear(sch));
  assert.ok(o.indexOf('recetas') < o.indexOf('variantes_producto'));
  assert.ok(o.indexOf('variantes_producto') < o.indexOf('productos'));
});
