import 'dart:convert';
import 'api_client.dart';

class DeudasService {
  static Future<Map<String, dynamic>> getAll(String uid, {bool incluirSaldadas = false}) async {
    final param = incluirSaldadas ? '&incluir_saldadas=1' : '';
    final res = await ApiClient.get('/deudas?firebase_uid=$uid$param');
    return jsonDecode(res.body) as Map<String, dynamic>;
  }

  static Future<Map<String, dynamic>> crear(Map<String, dynamic> body) async {
    final res = await ApiClient.post('/deudas', body);
    if (res.statusCode == 201) return jsonDecode(res.body) as Map<String, dynamic>;
    final err = jsonDecode(res.body)['error'] ?? 'Error ${res.statusCode}';
    throw Exception(err);
  }

  static Future<Map<String, dynamic>> editar(int id, Map<String, dynamic> body) async {
    final res = await ApiClient.put('/deudas/$id', body);
    return jsonDecode(res.body) as Map<String, dynamic>;
  }

  static Future<Map<String, dynamic>> registrarAbono(
      int id, String uid, double monto, {String? fechaProximoPago}) async {
    final body = <String, dynamic>{'firebase_uid': uid, 'monto_abono': monto};
    if (fechaProximoPago != null) body['fecha_proximo_pago'] = fechaProximoPago;
    final res = await ApiClient.patch('/deudas/$id/abono', body);
    return jsonDecode(res.body) as Map<String, dynamic>;
  }

  static Future<void> archivar(int id, String uid) async {
    final res = await ApiClient.delete('/deudas/$id?firebase_uid=$uid');
    if (res.statusCode != 200) throw Exception(jsonDecode(res.body)['error'] ?? 'Error al archivar la deuda');
  }

  // J2 — backfill: regenera los eventos de calendario de todas las deudas
  // activas. Crear/editar una deuda ya lo dispara solo; esto cubre deudas
  // que existían antes de ese fix y nunca generaron su evento.
  static Future<void> syncCalendario(String uid) async {
    await ApiClient.post('/deudas/sync-calendario', {'firebase_uid': uid});
  }

  static Future<Map<String, dynamic>> getProyeccion(String uid) async {
    final res = await ApiClient.get('/deudas/proyeccion?firebase_uid=$uid');
    return jsonDecode(res.body) as Map<String, dynamic>;
  }

  static Future<Map<String, dynamic>> getSimulador(
      String uid, double extraMensual, String estrategia) async {
    final res = await ApiClient.get(
        '/deudas/simulador?firebase_uid=$uid&extra_mensual=$extraMensual&estrategia=$estrategia');
    return jsonDecode(res.body) as Map<String, dynamic>;
  }

  static Future<Map<String, dynamic>> getPlan(
      String uid, String estrategia, double extraMensual) async {
    final res = await ApiClient.get(
        '/deudas/plan?firebase_uid=$uid&estrategia=$estrategia&extra_mensual=$extraMensual');
    return jsonDecode(res.body) as Map<String, dynamic>;
  }

  // ── Cobros por descuento directo ("¿el banco ya hizo el cobro?") ─────────
  static Future<List<Map<String, dynamic>>> cobrosPendientes(String uid) async {
    final res = await ApiClient.get('/user/cobros-pendientes?firebase_uid=$uid');
    if (res.statusCode != 200) return [];
    final j = jsonDecode(res.body) as Map<String, dynamic>;
    return (j['cobros'] as List? ?? []).cast<Map<String, dynamic>>();
  }

  /// accion: confirmar | posponer | dejar_de_preguntar | volver_a_preguntar
  static Future<Map<String, dynamic>> responderCobro(String uid, int deudaId, String accion,
      {double? monto}) async {
    final res = await ApiClient.post('/user/deudas/$deudaId/cobro', {
      'firebase_uid': uid,
      'accion': accion,
      if (monto != null) 'monto': monto,
    });
    final j = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400) throw Exception(j['error'] ?? 'Error ${res.statusCode}');
    return j;
  }
}
