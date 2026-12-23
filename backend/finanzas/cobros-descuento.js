'use strict';

/**
 * Deudas con descuento directo (planilla / débito automático del banco).
 *
 * REGLA FINANCIERA CENTRAL
 *   El ingreso neto que el usuario declara ya viene SIN ese descuento. Por tanto la cuota
 *   de una deuda con descuento directo:
 *     - NO es un compromiso de caja (no se resta otra vez del disponible),
 *     - SÍ reduce el saldo de la deuda cuando el usuario confirma que el cobro ocurrió,
 *     - NUNCA se marca como pagada por el solo paso del tiempo: requiere confirmación.
 */

const centavos = (v) => Math.round(Number(v ?? 0) * 100);
const dinero = (c) => c / 100;
const esDescuento = (d) => d && (d.descuento_directo === true || Number(d.descuento_directo) === 1);

/** Ids de deudas con descuento directo (para neutralizar su efecto en caja). */
function idsDescuento(deudas) {
  return new Set((deudas || []).filter(esDescuento).map((d) => Number(d.id)));
}

/** Gastos fijos del perfil que NO son caja porque son el espejo de una deuda con descuento directo. */
function fijosQueCuentanEnCaja(gastosFijos, ids) {
  return (gastosFijos || []).filter((g) => !(g.deuda_id != null && ids.has(Number(g.deuda_id))));
}

function deudasQueCuentanEnCaja(deudas, ids) {
  return (deudas || []).filter((d) => !ids.has(Number(d.id)));
}

const cuotaDe = (d) => (Number(d.es_letra) === 1 ? Number(d.cuota_fija || 0) : Number(d.pago_minimo || 0));

/** Días del mes en que se descuenta (dia_pago / dia_pago_2, o el día de fecha_proximo_pago). */
function diasDeCobro(d) {
  let dias = [d.dia_pago, d.dia_pago_2].filter((x) => x != null && Number(x) >= 1).map(Number);
  if (!dias.length && d.fecha_proximo_pago) {
    const f = new Date(d.fecha_proximo_pago);
    if (!isNaN(f)) dias = [f.getUTCDate()];
  }
  return [...new Set(dias)].sort((a, b) => a - b);
}

/**
 * Cobros que ya "tocan" y siguen sin confirmar este mes.
 * @param deudas        deudas activas (con descuento_directo, seguimiento_cobro, cobro_pospuesto_hasta)
 * @param confirmados   Map deudaId → cantidad de cobros confirmados en el mes
 * @param hoy           { anio, mes, dia }
 * @param ahora         Date (para el aplazamiento de 12 h)
 */
function cobrosPendientes(deudas, confirmados, hoy, ahora = new Date()) {
  const out = [];
  for (const d of deudas || []) {
    if (!esDescuento(d) || Number(d.activa) === 0) continue;
    if (d.seguimiento_cobro != null && Number(d.seguimiento_cobro) === 0) continue;
    if (Number(d.monto_pendiente) <= 0) continue;
    const dias = diasDeCobro(d);
    if (!dias.length) continue;
    // Un día 30/31 en un mes más corto se cobra el último día del mes (igual que el calendario).
    const ultimoDia = new Date(hoy.anio, hoy.mes, 0).getDate();
    const diasMes = dias.map((x) => Math.min(x, ultimoDia));
    const toca = diasMes.filter((x) => x <= hoy.dia).length; // cuántos cobros ya debieron ocurrir
    const hechos = (confirmados && confirmados.get(Number(d.id))) || 0;
    if (hechos >= toca) continue;
    if (d.cobro_pospuesto_hasta && new Date(d.cobro_pospuesto_hasta) > ahora) continue;
    const cuotaMes = cuotaDe(d);
    out.push({
      deuda_id: Number(d.id),
      nombre: d.nombre,
      monto: dinero(Math.round(centavos(cuotaMes) / dias.length)),
      dia_cobro: diasMes[hechos],
      pospuesto: false,
    });
  }
  return out;
}

/**
 * Aplica un cobro confirmado al saldo. Mismo modelo que el simulador de deudas:
 * el saldo acumula el interés del periodo y luego se resta el pago.
 *   nuevoSaldo = max(0, saldo × (1 + tasa/12/pagosPorMes) − pago)
 */
function aplicarCobro({ saldo, tasaAnualPct = 0, pago, pagosPorMes = 1 }) {
  const s = centavos(saldo);
  const p = centavos(pago);
  const tasaPeriodo = Number(tasaAnualPct || 0) / 100 / 12 / Math.max(1, pagosPorMes);
  const interes = Math.round(s * tasaPeriodo);
  const conInteres = s + interes;
  const pagoReal = Math.min(p, conInteres);
  const nuevo = Math.max(0, conInteres - pagoReal);
  return {
    interes: dinero(interes),
    capital: dinero(Math.max(0, pagoReal - interes)),
    pago_aplicado: dinero(pagoReal),
    nuevo_saldo: dinero(nuevo),
    saldada: nuevo === 0,
  };
}

/**
 * Ids de TODAS las deudas con descuento directo del usuario, también las ya saldadas (activa = 0):
 * sus cobros históricos siguen sin ser gasto de caja aunque la deuda ya no esté activa.
 */
async function cargarIdsDescuento(db, firebaseUid) {
  const [rows] = await db.execute(
    'SELECT id FROM deudas WHERE firebase_uid = ? AND descuento_directo = 1',
    [firebaseUid]);
  return new Set(rows.map((r) => Number(r.id)));
}

const HORAS_POSPONER = 12;
const posponerHasta = (ahora = new Date()) => new Date(ahora.getTime() + HORAS_POSPONER * 3600 * 1000);

module.exports = {
  cargarIdsDescuento,
  esDescuento, idsDescuento, fijosQueCuentanEnCaja, deudasQueCuentanEnCaja,
  diasDeCobro, cobrosPendientes, aplicarCobro, posponerHasta, HORAS_POSPONER, cuotaDe,
};
