/**
 * lib/auth.js — Autenticación real del backend.
 *
 * ANTES: el backend confiaba en el `firebase_uid` (= email) que mandaba el cliente.
 * Cualquiera que supiera un email podía leer/escribir los datos financieros de otra persona.
 *
 * AHORA: cada petición debe traer `Authorization: Bearer <token de Google>`.
 * El token se verifica contra Google (tokeninfo), se obtiene el email VERIFICADO y
 * se obliga a que cualquier `firebase_uid` enviado (query/body) coincida con él.
 * Si el cliente no envía `firebase_uid`, se rellena con el email verificado.
 *
 * Tipos de token aceptados:
 *  - id_token (JWT, 3 partes)  → https://oauth2.googleapis.com/tokeninfo?id_token=
 *  - access_token (google_sign_in en web) → https://oauth2.googleapis.com/tokeninfo?access_token=
 *
 * Modo desarrollo (SOLO local): AUTH_DEV_BYPASS=1 acepta `Bearer dev:<email>`.
 * Nunca se debe definir en producción; el servidor se niega a arrancar si NODE_ENV=production.
 */

// Client IDs de Google OAuth del proyecto (son identificadores públicos, no secretos).
// Se pueden sobreescribir con GOOGLE_CLIENT_IDS="id1,id2".
const DEFAULT_CLIENT_IDS = [
  '750057422826-00pupm87b438ettnjqnd7qj1pgr7ji8u.apps.googleusercontent.com', // web
  '750057422826-3o1qb8ktipid08qhukbou430ocjp8k3i.apps.googleusercontent.com', // android
  '750057422826-uk1ara66d751tiqqn8h1gi1edl5rk3gg.apps.googleusercontent.com', // android
];

// Clave efímera por proceso para llamadas internas (el servidor llamándose a sí mismo).
const crypto = require('crypto');
const INTERNAL_KEY = crypto.randomBytes(24).toString('hex');

const MAX_CACHE_MS = 5 * 60 * 1000;
const _cache = new Map(); // token -> { email, exp }

function allowedClientIds(env = process.env) {
  const raw = env.GOOGLE_CLIENT_IDS;
  if (raw && raw.trim()) return raw.split(',').map((s) => s.trim()).filter(Boolean);
  return DEFAULT_CLIENT_IDS;
}

function normEmail(e) {
  return String(e || '').trim().toLowerCase();
}

// Rutas que no requieren sesión de usuario.
const PUBLIC_PATHS = new Set(['/', '/health']);
// /logs usa su propio secreto de operador (LOG_SECRET), no una sesión de usuario.
const OWN_AUTH_PATHS = new Set(['/logs']);

async function verifyWithGoogle(token, fetchImpl, env = process.env) {
  const isJwt = token.split('.').length === 3;
  const url =
    'https://oauth2.googleapis.com/tokeninfo?' +
    (isJwt ? 'id_token=' : 'access_token=') +
    encodeURIComponent(token);
  const res = await fetchImpl(url);
  if (!res.ok) return null;
  const info = await res.json();
  const email = normEmail(info.email);
  const verified = info.email_verified === true || info.email_verified === 'true';
  if (!email || !verified) return null;
  const aud = info.aud || info.azp || info.issued_to;
  if (!allowedClientIds(env).includes(aud)) return null;
  if (info.exp && Number(info.exp) * 1000 < Date.now()) return null;
  const ttl = info.expires_in ? Number(info.expires_in) * 1000 : MAX_CACHE_MS;
  return { email, ttl: Math.min(ttl, MAX_CACHE_MS) };
}

/**
 * Devuelve el email verificado para un token, o null.
 * `deps` permite inyectar fetch/env/reloj en los tests.
 */
async function resolveEmail(token, deps = {}) {
  const env = deps.env || process.env;
  const now = deps.now ? deps.now() : Date.now();
  if (!token) return null;

  if (token.startsWith('dev:')) {
    if (env.AUTH_DEV_BYPASS !== '1') return null;
    const email = normEmail(token.slice(4));
    return email.includes('@') ? email : null;
  }

  const hit = _cache.get(token);
  if (hit && hit.exp > now) return hit.email;

  const fetchImpl =
    deps.fetch || ((...a) => import('node-fetch').then(({ default: f }) => f(...a)));
  let r = null;
  try {
    r = await verifyWithGoogle(token, fetchImpl, env);
  } catch (_) {
    return null;
  }
  if (!r) return null;
  if (_cache.size > 2000) _cache.clear();
  _cache.set(token, { email: r.email, exp: now + r.ttl });
  return r.email;
}

function getBearer(req) {
  const h = req.headers && req.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : null;
}

/** Comprueba que ningún firebase_uid del request apunte a otra persona. Devuelve true si hay conflicto. */
function hayConflictoDeUid(req, email) {
  for (const bag of [req.query, req.body]) {
    if (bag && typeof bag === 'object' && bag.firebase_uid !== undefined && bag.firebase_uid !== null && bag.firebase_uid !== '') {
      if (normEmail(bag.firebase_uid) !== email) return true;
    }
  }
  return false;
}

function crearMiddleware(deps = {}) {
  return async function authMiddleware(req, res, next) {
    if (req.method === 'OPTIONS') return next();
    if (PUBLIC_PATHS.has(req.path) || OWN_AUTH_PATHS.has(req.path)) return next();

    const token = getBearer(req);
    if (token && token === INTERNAL_KEY && req.ip && /(^|:)(127\.0\.0\.1|1)$/.test(req.ip)) {
      // Llamada interna: confía en el firebase_uid ya verificado por la petición original.
      return next();
    }
    const email = await resolveEmail(token, deps);
    if (!email) {
      return res.status(401).json({ error: 'Sesión no válida. Inicia sesión de nuevo.', code: 'AUTH_REQUIRED' });
    }
    if (hayConflictoDeUid(req, email)) {
      return res.status(403).json({ error: 'No tienes acceso a los datos de otra cuenta.', code: 'UID_MISMATCH' });
    }
    req.authEmail = email;
    // Rellena/normaliza firebase_uid con la identidad verificada.
    if (req.query && typeof req.query === 'object') req.query.firebase_uid = email;
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) req.body.firebase_uid = email;
    next();
  };
}

/** Falla al arrancar si se dejó el bypass de desarrollo activo en producción. */
function assertConfigSegura(env = process.env) {
  if (env.AUTH_DEV_BYPASS === '1' && (env.NODE_ENV === 'production' || env.RENDER)) {
    throw new Error('AUTH_DEV_BYPASS no puede estar activo en producción');
  }
}

function _clearCache() {
  _cache.clear();
}

module.exports = { INTERNAL_KEY, crearMiddleware, resolveEmail, assertConfigSegura, hayConflictoDeUid, allowedClientIds, normEmail, _clearCache };
