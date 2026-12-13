/**
 * routes/mis_datos.js — Privacidad y control de los datos propios.
 *
 *  GET  /user/exportar-datos                 → descarga JSON con todos mis datos
 *  GET  /user/reiniciar-datos/vista-previa   → cuántas filas se borrarían (no borra nada)
 *  POST /user/reiniciar-datos                → respalda en el servidor y borra TODOS mis datos financieros
 *  POST /user/restaurar-respaldo             → deshace el último reinicio (si la cuenta sigue vacía)
 *
 * La identidad sale del token verificado (req.authEmail), nunca de un parámetro del cliente.
 */
const express = require('express');
const { pool } = require('../lib/db');
const { reiniciar, restaurar, exportar } = require('../lib/reset_usuario');
const { _logInfo, _logError } = require('../lib/logger');

const router = express.Router();
const FRASE = 'BORRAR MIS DATOS';

async function conConexion(fn) {
  const conn = await pool.promise().getConnection();
  try { return await fn(conn); } finally { conn.release(); }
}

router.get('/user/exportar-datos', async (req, res) => {
  try {
    const data = await conConexion((c) => exportar(c, req.authEmail));
    res.setHeader('Content-Disposition', 'attachment; filename="salarying-mis-datos.json"');
    res.json(data);
  } catch (e) { _logError('/user/exportar-datos', e.message, req.authEmail); res.status(500).json({ error: 'No se pudo exportar' }); }
});

router.get('/user/reiniciar-datos/vista-previa', async (req, res) => {
  try {
    const r = await conConexion((c) => reiniciar(c, req.authEmail, { dryRun: true }));
    res.json({ total: r.total, filas: r.filas, compartido_no_tocado: r.compartido_no_tocado });
  } catch (e) { _logError('/user/reiniciar-datos/vista-previa', e.message, req.authEmail); res.status(500).json({ error: 'No se pudo calcular' }); }
});

router.post('/user/reiniciar-datos', async (req, res) => {
  if ((req.body || {}).confirmacion !== FRASE)
    return res.status(400).json({ error: `Escribe exactamente "${FRASE}" para confirmar.` });
  try {
    const r = await conConexion((c) => reiniciar(c, req.authEmail, { motivo: 'reinicio-usuario' }));
    _logInfo('/user/reiniciar-datos', `filas borradas: ${r.total}, respaldo ${r.respaldo_id}`, req.authEmail);
    res.json({ ok: true, borradas: r.total, respaldo_id: r.respaldo_id });
  } catch (e) { _logError('/user/reiniciar-datos', e.message, req.authEmail); res.status(500).json({ error: 'No se pudo reiniciar; no se borró nada.' }); }
});

router.post('/user/restaurar-respaldo', async (req, res) => {
  try {
    const r = await conConexion((c) => restaurar(c, req.authEmail, (req.body || {}).respaldo_id));
    res.json({ ok: true, ...r });
  } catch (e) { res.status(409).json({ error: e.message }); }
});

module.exports = router;
