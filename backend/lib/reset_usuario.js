/**
 * lib/reset_usuario.js — Exportar, respaldar, borrar y restaurar los datos financieros de UN usuario.
 *
 * Garantías de seguridad:
 *  - Todo se filtra por el propietario (firebase_uid / user_id). Nunca se toca otro usuario.
 *  - Las tablas se DESCUBREN desde information_schema (no hay lista manual que se desactualice).
 *  - Las tablas hijas sin columna de propietario se alcanzan por su llave foránea hacia un padre del usuario.
 *  - Preservadas siempre: server_logs (operación), user_settings (preferencias), respaldos_usuario,
 *    y las tablas shared_* (contienen datos de OTRAS personas; solo se reportan).
 *  - Antes de borrar se guarda un respaldo completo (JSON) en la tabla respaldos_usuario.
 *  - Todo el borrado ocurre en una transacción: o se borra todo o no se borra nada.
 */

const PRESERVAR = new Set(['server_logs', 'user_settings', 'respaldos_usuario']);
const COL_OWNER = ['firebase_uid', 'user_id'];

const esCompartida = (t) => t.startsWith('shared_');

async function esquema(conn) {
  const [cols] = await conn.query(
    `SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()`
  );
  const [fks] = await conn.query(
    `SELECT TABLE_NAME t, COLUMN_NAME c, REFERENCED_TABLE_NAME rt, REFERENCED_COLUMN_NAME rc
       FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`
  );
  const columnas = {};
  for (const r of cols) (columnas[r.t] ||= []).push(r.c);
  return { columnas, fks };
}

/**
 * Plan: { directas: [{tabla, col}], hijas: [{tabla, via: [{col, padre, padreCol}...]}], sinDueño: [tabla] }
 * hijas se resuelven recursivamente hacia una tabla directa (o hija ya resuelta).
 */
function planear({ columnas, fks }) {
  const directas = [];
  const resuelto = new Map(); // tabla -> {col(owner)} | {fk, padre}
  for (const [t, cs] of Object.entries(columnas)) {
    if (PRESERVAR.has(t) || esCompartida(t)) continue;
    const col = COL_OWNER.find((c) => cs.includes(c));
    if (col) {
      directas.push({ tabla: t, col });
      resuelto.set(t, { col });
    }
  }
  const hijas = [];
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const t of Object.keys(columnas)) {
      if (PRESERVAR.has(t) || esCompartida(t) || resuelto.has(t)) continue;
      const fk = fks.find((f) => f.t === t && resuelto.has(f.rt) && !PRESERVAR.has(f.rt));
      if (fk) {
        resuelto.set(t, { fk });
        hijas.push({ tabla: t, col: fk.c, padre: fk.rt, padreCol: fk.rc });
        cambio = true;
      }
    }
  }
  const sinDueno = Object.keys(columnas).filter(
    (t) => !PRESERVAR.has(t) && !esCompartida(t) && !resuelto.has(t)
  );
  return { directas, hijas, sinDueno, resuelto };
}

/** Condición SQL (con params) que selecciona las filas de `tabla` que pertenecen al usuario. */
function condicion(plan, tabla, uid) {
  const r = plan.resuelto.get(tabla);
  if (r.col) return { sql: `\`${tabla}\`.\`${r.col}\` = ?`, params: [uid] };
  const sub = condicion(plan, r.fk.rt, uid);
  return {
    sql: `\`${tabla}\`.\`${r.fk.c}\` IN (SELECT \`${r.fk.rc}\` FROM \`${r.fk.rt}\` WHERE ${sub.sql})`,
    params: sub.params,
  };
}

async function contarFilas(conn, plan, uid) {
  const out = {};
  for (const t of plan.resuelto.keys()) {
    const c = condicion(plan, t, uid);
    const [[row]] = await conn.query(`SELECT COUNT(*) n FROM \`${t}\` WHERE ${c.sql}`, c.params);
    if (row.n > 0) out[t] = Number(row.n);
  }
  return out;
}

/** Tablas compartidas donde el usuario figura (no se borran; se reportan). */
async function resumenCompartido(conn, columnas, uid) {
  const out = {};
  for (const [t, cs] of Object.entries(columnas)) {
    if (!esCompartida(t)) continue;
    const cond = ['firebase_uid', 'owner_uid', 'actor_uid', 'pagador_uid', 'receptor_uid', 'firebase_uid_personal']
      .filter((c) => cs.includes(c));
    if (!cond.length) continue;
    const [[r]] = await conn.query(
      `SELECT COUNT(*) n FROM \`${t}\` WHERE ${cond.map((c) => `\`${c}\` = ?`).join(' OR ')}`,
      cond.map(() => uid)
    );
    if (r.n > 0) out[t] = Number(r.n);
  }
  return out;
}

async function exportar(conn, uid) {
  const sch = await esquema(conn);
  const plan = planear(sch);
  const datos = {};
  for (const t of plan.resuelto.keys()) {
    const c = condicion(plan, t, uid);
    const [rows] = await conn.query({
      sql: `SELECT * FROM \`${t}\` WHERE ${c.sql}`,
      values: c.params,
      // Fechas como texto tal cual las guarda MySQL (evita corrimientos por zona horaria).
      typeCast: (field, next) =>
        ['DATE', 'DATETIME', 'TIMESTAMP', 'NEWDATE'].includes(field.type) ? field.string() : next(),
    });
    if (rows.length) datos[t] = rows;
  }
  const [us] = await conn.query('SELECT * FROM user_settings WHERE firebase_uid = ?', [uid]).catch(() => [[]]);
  return {
    version: 1,
    generado: new Date().toISOString(),
    firebase_uid: uid,
    tablas: datos,
    user_settings: us,
  };
}

async function asegurarTablaRespaldos(conn) {
  await conn.query(`CREATE TABLE IF NOT EXISTS respaldos_usuario (
    id INT AUTO_INCREMENT PRIMARY KEY,
    firebase_uid VARCHAR(255) NOT NULL,
    motivo VARCHAR(100) NOT NULL,
    filas INT NOT NULL DEFAULT 0,
    contenido LONGTEXT NOT NULL,
    creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_resp_uid (firebase_uid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

/** Orden de borrado: hijas más profundas primero, luego las directas. */
function ordenBorrado(plan) {
  const prof = (t) => {
    const r = plan.resuelto.get(t);
    return r.col ? 0 : 1 + prof(r.fk.rt);
  };
  return [...plan.resuelto.keys()].sort((a, b) => prof(b) - prof(a));
}

/**
 * Reinicia los datos financieros del usuario.
 * @param {object} conn conexión mysql2/promise (el llamador pasa una conexión del pool)
 * @param {string} uid email del usuario
 * @param {object} opts { dryRun, motivo }
 */
async function reiniciar(conn, uid, opts = {}) {
  if (!uid || !uid.includes('@')) throw new Error('uid inválido');
  uid = uid.trim().toLowerCase();
  const sch = await esquema(conn);
  const plan = planear(sch);
  const filas = await contarFilas(conn, plan, uid);
  const compartido = await resumenCompartido(conn, sch.columnas, uid);
  const total = Object.values(filas).reduce((a, b) => a + b, 0);
  const base = { uid, filas, total, compartido_no_tocado: compartido, sin_dueno_no_tocadas: plan.sinDueno };
  if (opts.dryRun) return { ...base, dryRun: true };

  await asegurarTablaRespaldos(conn);
  const backup = await exportar(conn, uid);
  const [ins] = await conn.query(
    'INSERT INTO respaldos_usuario (firebase_uid, motivo, filas, contenido) VALUES (?,?,?,?)',
    [uid, opts.motivo || 'reinicio', total, JSON.stringify(backup)]
  );

  await conn.beginTransaction();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    const borradas = {};
    for (const t of ordenBorrado(plan)) {
      const c = condicion(plan, t, uid);
      const [r] = await conn.query(`DELETE FROM \`${t}\` WHERE ${c.sql}`, c.params);
      if (r.affectedRows) borradas[t] = r.affectedRows;
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    await conn.commit();
    return { ...base, respaldo_id: ins.insertId, borradas };
  } catch (e) {
    await conn.rollback();
    await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
    throw e;
  }
}

/** Restaura un respaldo (solo del mismo usuario). Falla si el usuario ya tiene datos. */
async function restaurar(conn, uid, respaldoId) {
  uid = uid.trim().toLowerCase();
  await asegurarTablaRespaldos(conn);
  const [[row]] = respaldoId
    ? await conn.query('SELECT * FROM respaldos_usuario WHERE id = ? AND firebase_uid = ?', [respaldoId, uid]).then((r) => [[r[0][0]]])
    : await conn.query('SELECT * FROM respaldos_usuario WHERE firebase_uid = ? ORDER BY id DESC LIMIT 1', [uid]).then((r) => [[r[0][0]]]);
  if (!row) throw new Error('No hay respaldo para este usuario');
  const sch = await esquema(conn);
  const plan = planear(sch);
  const actual = await contarFilas(conn, plan, uid);
  if (Object.keys(actual).length) throw new Error('La cuenta ya tiene datos; reinícila antes de restaurar');
  const backup = JSON.parse(row.contenido);
  if (backup.firebase_uid !== uid) throw new Error('El respaldo pertenece a otro usuario');

  await conn.beginTransaction();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    const restauradas = {};
    for (const [t, rows] of Object.entries(backup.tablas)) {
      if (!plan.resuelto.has(t)) continue; // solo tablas conocidas y del usuario
      for (const r of rows) {
        const cols = Object.keys(r).filter((c) => sch.columnas[t].includes(c));
        const vals = cols.map((c) => normalizar(r[c]));
        await conn.query(
          `INSERT INTO \`${t}\` (${cols.map((c) => `\`${c}\``).join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
          vals
        );
      }
      restauradas[t] = rows.length;
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    await conn.commit();
    return { restauradas };
  } catch (e) {
    await conn.rollback();
    await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
    throw e;
  }
}

// JSON convierte Date a ISO string; MySQL acepta 'YYYY-MM-DDTHH:MM:SS.000Z' en DATETIME/TIMESTAMP en modo no estricto,
// pero lo normalizamos a 'YYYY-MM-DD HH:MM:SS' para ser seguros.
function normalizar(v) {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v)) {
    return v.replace('T', ' ').replace(/\.\d+Z$/, '').replace('Z', '');
  }
  if (v && typeof v === 'object' && v.type === 'Buffer') return Buffer.from(v.data);
  return v;
}

module.exports = { planear, condicion, esquema, exportar, reiniciar, restaurar, ordenBorrado };
