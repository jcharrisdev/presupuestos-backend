/**
 * routes/deudas_cobros.js — Seguimiento de cobros por descuento directo.
 *
 *  GET  /user/cobros-pendientes            → cobros que ya tocan y no se han confirmado
 *  POST /user/deudas/:id/cobro             → { accion: 'confirmar' | 'posponer' | 'dejar_de_preguntar' | 'volver_a_preguntar', monto? }
 *
 * "confirmar" es ATÓMICO (transacción): crea el gasto pagado del mes y baja el saldo.
 * Nada se marca como pagado sin confirmación del usuario.
 */
const express = require('express');
const { pool, db } = require('../lib/db');
const { _logInfo, _logError } = require('../lib/logger');
const { _actualizarTotalesMes, _recalcularEstimadosAnio } = require('../lib/mes_helpers');
const {
  cobrosPendientes, aplicarCobro, posponerHasta, diasDeCobro, cuotaDe, HORAS_POSPONER,
} = require('../finanzas/cobros-descuento');

const router = express.Router();

const hoyLocal = (d = new Date()) => ({ anio: d.getFullYear(), mes: d.getMonth() + 1, dia: d.getDate() });
const iso = ({ anio, mes, dia }) => `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;

async function confirmadosDelMes(dbLike, uid, anio, mes) {
  const [rows] = await dbLike.execute(
    `SELECT origen_deuda_id AS id, COUNT(*) AS n FROM registros_gasto
      WHERE firebase_uid = ? AND anio = ? AND mes = ? AND pagado = 1 AND origen_deuda_id IS NOT NULL
      GROUP BY origen_deuda_id`, [uid, anio, mes]);
  return new Map(rows.map((r) => [Number(r.id), Number(r.n)]));
}

router.get('/user/cobros-pendientes', async (req, res) => {
  const uid = req.authEmail || req.query.firebase_uid;
  try {
    const hoy = hoyLocal();
    const [deudas] = await db.execute(
      `SELECT * FROM deudas WHERE firebase_uid = ? AND activa = 1 AND descuento_directo = 1`, [uid]);
    const conf = await confirmadosDelMes(db, uid, hoy.anio, hoy.mes);
    res.json({ cobros: cobrosPendientes(deudas, conf, hoy), horas_posponer: HORAS_POSPONER });
  } catch (e) { _logError('/user/cobros-pendientes', e.message, uid); res.status(500).json({ error: 'No se pudieron cargar los cobros' }); }
});

router.post('/user/deudas/:id/cobro', async (req, res) => {
  const uid = req.authEmail || req.body.firebase_uid;
  const id = Number(req.params.id);
  const { accion, monto } = req.body || {};
  if (!['confirmar', 'posponer', 'dejar_de_preguntar', 'volver_a_preguntar'].includes(accion))
    return res.status(400).json({ error: 'accion inválida' });
  try {
    const [[deuda]] = await db.execute(
      `SELECT * FROM deudas WHERE id = ? AND firebase_uid = ? AND activa = 1`, [id, uid]);
    if (!deuda) return res.status(404).json({ error: 'Deuda no encontrada' });
    if (Number(deuda.descuento_directo) !== 1)
      return res.status(400).json({ error: 'Esta deuda no es de descuento directo' });

    if (accion === 'posponer') {
      const hasta = posponerHasta();
      await db.execute(`UPDATE deudas SET cobro_pospuesto_hasta = ? WHERE id = ? AND firebase_uid = ?`, [hasta, id, uid]);
      return res.json({ ok: true, volver_a_preguntar: hasta.toISOString() });
    }
    if (accion === 'dejar_de_preguntar' || accion === 'volver_a_preguntar') {
      await db.execute(`UPDATE deudas SET seguimiento_cobro = ?, cobro_pospuesto_hasta = NULL WHERE id = ? AND firebase_uid = ?`,
        [accion === 'volver_a_preguntar' ? 1 : 0, id, uid]);
      return res.json({ ok: true });
    }

    // ── confirmar (atómico) ───────────────────────────────────────────────
    // Todo ocurre dentro de la transacción y con la fila de la deuda bloqueada (FOR UPDATE):
    // dos confirmaciones simultáneas se ejecutan una detrás de otra y la segunda ve el saldo
    // y la cuenta de cobros ya actualizados (no duplica el gasto ni pierde una rebaja de saldo).
    const hoy = hoyLocal();
    const conn = await pool.promise().getConnection();
    let registroId, mesId, aplicado, nombreDeuda;
    try {
      await conn.beginTransaction();
      const [[d]] = await conn.execute(
        `SELECT * FROM deudas WHERE id = ? AND firebase_uid = ? AND activa = 1 FOR UPDATE`, [id, uid]);
      if (!d) { await conn.rollback(); return res.status(409).json({ error: 'Esta deuda ya no tiene saldo pendiente.' }); }
      const dias = diasDeCobro(d);
      const pagosPorMes = Math.max(1, dias.length);
      const conf = await confirmadosDelMes(conn, uid, hoy.anio, hoy.mes);
      if ((conf.get(id) || 0) >= pagosPorMes) {
        await conn.rollback();
        return res.status(409).json({ error: 'Este mes ya confirmaste todos los cobros de esta deuda.' });
      }
      const pago = monto != null ? Number(monto) : Math.round((cuotaDe(d) / pagosPorMes) * 100) / 100;
      if (!(pago > 0)) { await conn.rollback(); return res.status(400).json({ error: 'monto inválido' }); }
      aplicado = aplicarCobro({
        saldo: Number(d.monto_pendiente), tasaAnualPct: Number(d.tasa_interes || 0), pago, pagosPorMes,
      });
      nombreDeuda = d.nombre;

      const [[mesRow]] = await conn.execute(
        `SELECT id FROM meses_financieros WHERE firebase_uid = ? AND anio = ? AND mes = ?`, [uid, hoy.anio, hoy.mes]);
      if (!mesRow) { await conn.rollback(); return res.status(404).json({ error: 'Genera tu estado financiero primero.' }); }
      mesId = mesRow.id;
      const [r] = await conn.execute(
        `INSERT INTO registros_gasto (firebase_uid, mes_id, anio, mes, tipo, categoria, nombre, monto, fecha, pagado, origen_deuda_id, notas)
         VALUES (?, ?, ?, ?, 'fijo', 'deudas', ?, ?, ?, 1, ?, ?)`,
        [uid, mesId, hoy.anio, hoy.mes, d.nombre, aplicado.pago_aplicado, iso(hoy), id,
         'Descuento directo confirmado por el usuario']);
      registroId = r.insertId;
      const cuotasPagadas = Number(d.es_letra) === 1 ? Number(d.num_cuotas_pagadas || 0) + 1 : d.num_cuotas_pagadas;
      await conn.execute(
        `UPDATE deudas SET monto_pendiente = ?, activa = ?, num_cuotas_pagadas = ?, cobro_pospuesto_hasta = NULL
          WHERE id = ? AND firebase_uid = ?`,
        [aplicado.nuevo_saldo, aplicado.saldada ? 0 : 1, cuotasPagadas ?? null, id, uid]);
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    } finally { conn.release(); }

    _actualizarTotalesMes(mesId, uid).catch(() => {});
    _recalcularEstimadosAnio(uid, hoy.anio).catch(() => {});
    _logInfo(`/user/deudas/${id}/cobro`, `Cobro confirmado: ${nombreDeuda} $${aplicado.pago_aplicado}`, uid);
    res.json({ ok: true, registro_id: registroId, ...aplicado });
  } catch (e) {
    _logError(`/user/deudas/${id}/cobro`, e.message, uid);
    res.status(500).json({ error: 'No se pudo registrar el cobro; no se guardó nada.' });
  }
});

module.exports = router;
