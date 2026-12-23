# QA reproducible (navegador real)

Recorridos de usuario con Playwright contra una copia **local** (backend + MariaDB + build web con login de desarrollo).
Nunca apuntan a producción.

```bash
# 1. BD local (MariaDB/MySQL) con el esquema
mysql -uroot -e "create database salarying_dev; create user 'sal'@'127.0.0.1' identified by 'sal'; grant all on salarying_dev.* to 'sal'@'127.0.0.1'"
mysql -uroot salarying_dev < database/schema.sql; for f in database/migrations/*.sql; do mysql -uroot salarying_dev --force < $f; done

# 2. Backend con bypass de desarrollo (SOLO local; el servidor se niega a arrancar con él en producción)
cd backend && npm ci && AUTH_DEV_BYPASS=1 MYSQLHOST=127.0.0.1 MYSQLUSER=sal MYSQLPASSWORD=sal MYSQLDATABASE=salarying_dev MYSQLPORT=3306 PORT=3100 LOG_SECRET=dev node server.js

# 3. Build web de desarrollo (login de desarrollo + API local) y servirlo en :8080
flutter build web --no-web-resources-cdn --dart-define=DEV_AUTH_EMAIL=qa.local@example.com --dart-define=API_BASE_URL=http://localhost:3100 --output /tmp/webdev
(cd /tmp/webdev && python3 -m http.server 8080)

# 4. Recorridos
NODE_PATH=$(npm root -g) node docs/qa/journey1.js   # onboarding, gasto, descuento directo (preguntar/posponer/confirmar)
NODE_PATH=$(npm root -g) node docs/qa/journey2.js   # empezar de cero + restaurar
NODE_PATH=$(npm root -g) node docs/qa/journey3.js   # escritorio, sesión vencida, sin conexión
```
Los `.sh` son pruebas de API (aislamiento entre usuarios, descuento directo, esperado vs recibido, `api_hallazgos_revision.sh` = carrera de confirmaciones, deuda saldada, interruptor de seguimiento). Nota: `lib.js` usa coordenadas de un viewport de 390×844.
