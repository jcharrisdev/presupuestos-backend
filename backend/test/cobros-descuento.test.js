const test = require('node:test');
const assert = require('node:assert');
const C = require('../finanzas/cobros-descuento');
const { calcularResumenMensual } = require('../finanzas/resumen-mensual');

const prestamo = { id: 1, nombre: 'Préstamo carro', activa: 1, descuento_directo: 1, monto_pendiente: 5000,
  tasa_interes: 12, pago_minimo: 200, es_letra: 0, dia_pago: 15, dia_pago_2: 30 };

test('un cobro quincenal toca solo cuando llegó su día y no se ha confirmado', () => {
  const conf = new Map();
  assert.strictEqual(C.cobrosPendientes([prestamo], conf, { anio: 2026, mes: 12, dia: 10 }).length, 0);
  const d15 = C.cobrosPendientes([prestamo], conf, { anio: 2026, mes: 12, dia: 15 });
  assert.strictEqual(d15.length, 1);
  assert.strictEqual(d15[0].monto, 100); // 200 al mes en 2 descuentos
  conf.set(1, 1); // ya confirmó el del 15
  assert.strictEqual(C.cobrosPendientes([prestamo], conf, { anio: 2026, mes: 12, dia: 20 }).length, 0);
  assert.strictEqual(C.cobrosPendientes([prestamo], conf, { anio: 2026, mes: 12, dia: 30 }).length, 1);
});

test('posponer oculta 12 horas y luego vuelve a preguntar; dejar de preguntar lo detiene', () => {
  const ahora = new Date('2026-12-15T10:00:00Z');
  const hoy = { anio: 2026, mes: 12, dia: 15 };
  const pos = { ...prestamo, cobro_pospuesto_hasta: C.posponerHasta(ahora) };
  assert.strictEqual(C.cobrosPendientes([pos], new Map(), hoy, new Date('2026-12-15T21:59:00Z')).length, 0);
  assert.strictEqual(C.cobrosPendientes([pos], new Map(), hoy, new Date('2026-12-15T22:01:00Z')).length, 1);
  assert.strictEqual(C.cobrosPendientes([{ ...prestamo, seguimiento_cobro: 0 }], new Map(), hoy).length, 0);
});

test('solo descuento directo; deuda manual o saldada no genera pregunta', () => {
  const hoy = { anio: 2026, mes: 12, dia: 15 };
  assert.strictEqual(C.cobrosPendientes([{ ...prestamo, descuento_directo: 0 }], new Map(), hoy).length, 0);
  assert.strictEqual(C.cobrosPendientes([{ ...prestamo, monto_pendiente: 0 }], new Map(), hoy).length, 0);
});

test('aplicarCobro: interés del periodo y luego pago; no deja saldo negativo', () => {
  const r = C.aplicarCobro({ saldo: 5000, tasaAnualPct: 12, pago: 100, pagosPorMes: 2 });
  assert.strictEqual(r.interes, 25);           // 5000 × 12% / 12 / 2
  assert.strictEqual(r.capital, 75);
  assert.strictEqual(r.nuevo_saldo, 4925);
  const fin = C.aplicarCobro({ saldo: 50, tasaAnualPct: 0, pago: 100, pagosPorMes: 1 });
  assert.strictEqual(fin.nuevo_saldo, 0);
  assert.strictEqual(fin.pago_aplicado, 50);
  assert.strictEqual(fin.saldada, true);
});

test('el resumen de caja NO resta dos veces una deuda con descuento directo', () => {
  const fijoEspejo = { id: 7, descripcion: 'Préstamo carro', monto_mensual: 200, deuda_id: 1 };
  const alquiler = { id: 8, descripcion: 'Alquiler', monto_mensual: 400 };
  const registros = [{ monto: 100, pagado: 1, origen_deuda_id: 1 }];
  const r = calcularResumenMensual({ ingreso: 1500, registros, gastosFijos: [fijoEspejo, alquiler], deudas: [prestamo] });
  assert.strictEqual(r.gastos_pagados, 0, 'el cobro confirmado no sale de la caja');
  assert.strictEqual(r.compromisos_pendientes, 400, 'solo el alquiler es compromiso de caja');
  assert.strictEqual(r.disponible_real, 1500);
  assert.strictEqual(r.disponible_proyectado, 1100);
});

test('sin descuento directo se comporta como antes', () => {
  const manual = { ...prestamo, descuento_directo: 0 };
  const r = calcularResumenMensual({ ingreso: 1500, registros: [], gastosFijos: [], deudas: [manual] });
  assert.strictEqual(r.compromisos_pendientes, 200);
});

test('cobro del día 30/31 en un mes corto se pide el último día del mes (febrero)', () => {
  const d = { ...prestamo, dia_pago: 31, dia_pago_2: null, activa: 1, monto_pendiente: 5000 };
  // 27 de febrero 2027 (28 días): todavía no toca
  assert.strictEqual(C.cobrosPendientes([d], new Map(), { anio: 2027, mes: 2, dia: 27 }).length, 0);
  // 28 de febrero: ya toca, y se muestra como día 28
  const out = C.cobrosPendientes([d], new Map(), { anio: 2027, mes: 2, dia: 28 });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].dia_cobro, 28);
});

test('una deuda saldada (activa=0) con descuento directo sigue fuera de la caja si se pasan sus ids', () => {
  // La deuda ya no viene en `deudas` (está saldada) pero sus cobros confirmados siguen en registros.
  const registros = [{ monto: 100, pagado: 1, origen_deuda_id: 1 }];
  const sin = calcularResumenMensual({ ingreso: 1500, registros, gastosFijos: [], deudas: [] });
  assert.strictEqual(sin.gastos_pagados, 100, 'sin los ids, el cobro se contaría como gasto (el bug)');
  const con = calcularResumenMensual({ ingreso: 1500, registros, gastosFijos: [], deudas: [], idsDescuento: new Set([1]) });
  assert.strictEqual(con.gastos_pagados, 0);
  assert.strictEqual(con.disponible_real, 1500);
});
