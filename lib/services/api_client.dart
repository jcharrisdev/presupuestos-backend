/// Capa de comunicación HTTP centralizada para toda la app.
///
/// Todos los widgets y pantallas deben usar [ApiClient] en lugar de
/// instanciar `http.Client` directamente. Esto garantiza que:
///   1. La URL base del backend siempre sea la misma.
///   2. El token de autenticación se inyecte automáticamente en cada petición.
///   3. Cuando se integre Firebase Auth, solo habrá UN lugar donde cambiar.
///   4. El timeout de red se aplica globalmente (evita pantallas colgadas).
import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;

/// Cliente HTTP estático con soporte para autenticación Bearer y timeout global.
///
/// Todos los métodos son estáticos (no necesitas instanciar la clase).
/// Ejemplo de uso:
/// ```dart
/// final res = await ApiClient.get('/presupuestos?firebase_uid=xxx');
/// final res = await ApiClient.post('/gastos', {'descripcion': 'Alquiler', ...});
/// ```
/// Error de red con mensaje apto para mostrar al usuario.
class ApiException implements Exception {
  final String message;
  const ApiException(this.message);
  @override
  String toString() => message;
}

class ApiClient {
  /// URL base del backend desplegado en Render.
  static const String baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://presupuestos-backend-h3l6.onrender.com',
  );

  /// Timeout global para todas las peticiones.
  ///
  /// Render (plan gratuito) duerme tras 15 minutos sin tráfico y tarda
  /// hasta 50 segundos en despertar. Sin timeout, la app se queda colgada
  /// mostrando solo el spinner. Con 55s el primer request tras una pausa
  /// larga tiene oportunidad de completar; los demás son instantáneos.
  static const Duration _timeout = Duration(seconds: 55);

  /// Umbral para mostrar aviso de conexión lenta (Render cold start).
  static const Duration _slowThreshold = Duration(seconds: 5);

  /// Se llama cuando una petición tarda más de [_slowThreshold] sin completarse.
  /// La UI puede suscribirse para mostrar el mensaje de cold start.
  static void Function(bool lento)? onSlowConnection;

  /// true = el servidor ya respondió al menos una vez en esta sesión.
  static bool _serverWarmed = false;

  /// Token de autenticación Bearer (Firebase Auth en sprint futuro).
  static String? _token;

  /// Guarda el token recibido tras el login con Firebase Auth.
  static void setToken(String token) => _token = token;

  /// Limpia el token al hacer logout.
  static void clearToken() {
    _token = null;
    _serverWarmed = false;
  }

  /// Headers comunes. Incluye Authorization si hay token activo.
  static Map<String, String> get _headers => {
    'Content-Type': 'application/json',
    if (_token != null) 'Authorization': 'Bearer $_token',
  };

  /// Ejecuta [request] y activa el aviso de conexión lenta si supera [_slowThreshold].
  static Future<http.Response> _withSlowWarning(Future<http.Response> request) async {
    Timer? timer;
    if (!_serverWarmed && onSlowConnection != null) {
      timer = Timer(_slowThreshold, () => onSlowConnection?.call(true));
    }
    try {
      final res = await request;
      _serverWarmed = true;
      return res;
    } finally {
      timer?.cancel();
      if (onSlowConnection != null) onSlowConnection?.call(false);
    }
  }

  /// Se invoca ante un 401: debe renovar el token y devolver true si lo logró.
  static Future<bool> Function()? onUnauthorized;

  /// Se invoca cuando la sesión no se pudo renovar (la UI vuelve al login).
  static void Function()? onSessionExpired;

  /// Envía la petición; si el backend responde 401 renueva el token y reintenta una vez.
  /// Los fallos de red se traducen a mensajes claros (nunca "ClientException: Failed to fetch…").
  static Future<http.Response> _send(Future<http.Response> Function() make) async {
    try {
      var res = await _withSlowWarning(make());
      if (res.statusCode == 401 && _token != null) {
        var renovado = false;
        if (onUnauthorized != null) renovado = await onUnauthorized!();
        if (renovado) res = await _withSlowWarning(make());
        if (res.statusCode == 401) onSessionExpired?.call();
      }
      return res;
    } on TimeoutException {
      throw const ApiException('Salarying tardó demasiado en responder. Inténtalo de nuevo en unos segundos.');
    } on http.ClientException {
      throw const ApiException('No hay conexión con Salarying. Revisa tu internet e inténtalo de nuevo.');
    }
  }

  /// GET con timeout. Lanza [TimeoutException] si el servidor no responde.
  static Future<http.Response> get(String path) => _send(() =>
      http.get(Uri.parse('$baseUrl$path'), headers: _headers).timeout(_timeout));

  /// POST con timeout.
  static Future<http.Response> post(String path, Map<String, dynamic> body) => _send(() =>
      http.post(Uri.parse('$baseUrl$path'), headers: _headers, body: jsonEncode(body))
          .timeout(_timeout));

  /// PUT con timeout.
  static Future<http.Response> put(String path, Map<String, dynamic> body) => _send(() =>
      http.put(Uri.parse('$baseUrl$path'), headers: _headers, body: jsonEncode(body))
          .timeout(_timeout));

  /// PATCH con timeout.
  static Future<http.Response> patch(String path, Map<String, dynamic> body) => _send(() =>
      http.patch(Uri.parse('$baseUrl$path'), headers: _headers, body: jsonEncode(body))
          .timeout(_timeout));

  /// DELETE con timeout. Acepta body opcional para operaciones que requieren confirmación.
  static Future<http.Response> delete(String path, {Map<String, dynamic>? body}) => _send(() =>
      http.delete(Uri.parse('$baseUrl$path'), headers: _headers,
          body: body != null ? jsonEncode(body) : null).timeout(_timeout));
}
