import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:google_sign_in/google_sign_in.dart';
import 'api_client.dart';
import 'cache_service.dart';

/// Usuario autenticado (independiente del proveedor).
class AuthUser {
  final String email;
  final String? displayName;
  final String? photoUrl;
  const AuthUser({required this.email, this.displayName, this.photoUrl});
}

/// Autenticación con Google.
///
/// El `firebase_uid` sigue siendo el email, pero ahora el backend lo VERIFICA:
/// cada petición lleva `Authorization: Bearer <token de Google>` y el servidor
/// solo entrega los datos del email que Google confirma (ver backend/lib/auth.js).
class AuthService {
  /// Client ID web de Google OAuth (identificador público, no es un secreto).
  static const String webClientId =
      '750057422826-00pupm87b438ettnjqnd7qj1pgr7ji8u.apps.googleusercontent.com';

  /// SOLO DESARROLLO: `--dart-define=DEV_AUTH_EMAIL=alguien@x.com` salta Google y usa
  /// el bypass `dev:` del backend local (que exige AUTH_DEV_BYPASS=1). En el build
  /// de producción esta constante queda vacía y el bypass no existe.
  static const String devEmail = String.fromEnvironment('DEV_AUTH_EMAIL');

  static final _googleSignIn = GoogleSignIn(
    scopes: ['email'],
    clientId: kIsWeb ? webClientId : null,
  );

  static AuthUser? _user;
  static AuthUser? get currentUser => _user;

  static Future<void> _publicarToken(GoogleSignInAccount account) async {
    final auth = await account.authentication;
    final token = auth.idToken ?? auth.accessToken;
    if (token != null) ApiClient.setToken(token);
    ApiClient.onUnauthorized = refreshToken;
  }

  static AuthUser _fromGoogle(GoogleSignInAccount a) =>
      AuthUser(email: a.email.toLowerCase(), displayName: a.displayName, photoUrl: a.photoUrl);

  /// Abre el selector de cuenta de Google. Retorna null si el usuario cancela.
  static Future<AuthUser?> signIn() async {
    if (devEmail.isNotEmpty) return _devUser();
    final account = await _googleSignIn.signIn();
    if (account == null) return null;
    await _publicarToken(account);
    return _user = _fromGoogle(account);
  }

  /// Recupera la sesión silenciosamente al iniciar la app.
  static Future<AuthUser?> silentSignIn() async {
    if (devEmail.isNotEmpty) return _devUser();
    try {
      final account = await _googleSignIn.signInSilently();
      if (account == null) return null;
      await _publicarToken(account);
      return _user = _fromGoogle(account);
    } catch (_) {
      return null;
    }
  }

  /// Renueva el token cuando el backend responde 401 (los tokens de Google duran ~1 h).
  /// Retorna true si se obtuvo un token nuevo.
  static Future<bool> refreshToken() async {
    if (devEmail.isNotEmpty) return false;
    try {
      final account = await _googleSignIn.signInSilently(reAuthenticate: true);
      if (account == null) return false;
      await _publicarToken(account);
      return true;
    } catch (_) {
      return false;
    }
  }

  static AuthUser _devUser() {
    final e = devEmail.toLowerCase();
    ApiClient.setToken('dev:$e');
    return _user = AuthUser(email: e, displayName: 'Dev');
  }

  /// Cierra la sesión del usuario actual y limpia el caché local del usuario.
  static Future<void> signOut() async {
    final u = _user;
    if (u != null) await CacheService.clearForUser(u.email);
    ApiClient.clearToken();
    _user = null;
    if (devEmail.isEmpty) await _googleSignIn.signOut();
  }
}
