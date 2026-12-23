import 'dart:convert';
import 'api_client.dart';
import 'cache_service.dart';

/// Control de los datos propios: exportar, ver qué se borraría, empezar de cero y deshacer.
class MisDatosService {
  static const frase = 'BORRAR MIS DATOS';

  static Future<String> exportarJson(String uid) async {
    final res = await ApiClient.get('/user/exportar-datos?firebase_uid=$uid');
    if (res.statusCode != 200) throw Exception('No se pudo exportar (${res.statusCode})');
    return const JsonEncoder.withIndent('  ').convert(jsonDecode(res.body));
  }

  static Future<Map<String, dynamic>> vistaPrevia(String uid) async {
    final res = await ApiClient.get('/user/reiniciar-datos/vista-previa?firebase_uid=$uid');
    if (res.statusCode != 200) throw Exception('No se pudo calcular (${res.statusCode})');
    return jsonDecode(res.body) as Map<String, dynamic>;
  }

  static Future<int> reiniciar(String uid) async {
    final res = await ApiClient.post('/user/reiniciar-datos', {'firebase_uid': uid, 'confirmacion': frase});
    final j = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode != 200) throw Exception(j['error'] ?? 'Error ${res.statusCode}');
    // Los datos borrados no deben reaparecer desde la copia local (los servicios la usan si el servidor responde 404).
    await CacheService.clearForUser(uid);
    return (j['borradas'] as num).toInt();
  }

  static Future<void> restaurar(String uid) async {
    final res = await ApiClient.post('/user/restaurar-respaldo', {'firebase_uid': uid});
    final j = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode != 200) throw Exception(j['error'] ?? 'Error ${res.statusCode}');
    await CacheService.clearForUser(uid);
  }
}
