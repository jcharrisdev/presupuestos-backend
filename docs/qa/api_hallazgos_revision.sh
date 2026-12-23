#!/bin/bash
# Verifica contra backend + MariaDB LOCAL los 6 hallazgos de la revisión automática del PR #19
B=localhost:3100; U=rv@test.com; H="Authorization: Bearer dev:$U"; J="Content-Type: application/json"
py() { python3 -c "$1"; }
reset() { curl -s -H "$H" -H "$J" -X POST $B/user/reiniciar-datos -d '{"confirmacion":"BORRAR MIS DATOS"}' >/dev/null
  curl -s -H "$H" -H "$J" -X POST $B/user/income -d '{"ingreso_neto_mensual":1500}' >/dev/null
  curl -s -H "$H" -H "$J" -X POST $B/user/estado-anual/generar -d "{\"anio\":$(date +%Y)}" >/dev/null; }
Y=$(date +%Y); M=$(date +%-m)
nueva() { curl -s -H "$H" -H "$J" -X POST $B/deudas -d "$1" | py "import json,sys; print(json.load(sys.stdin)['id'])"; }

echo "## 2) Dos confirmaciones SIMULTÁNEAS de la misma deuda"
reset
ID=$(nueva '{"nombre":"Prestamo A","tipo":"auto","monto_total":6000,"monto_pendiente":5000,"tasa_interes":0,"pago_minimo":200,"dia_pago":1,"descuento_directo":1}')
for i in 1 2 3 4; do curl -s -o /dev/null -w "%{http_code}\n" -H "$H" -H "$J" -X POST $B/user/deudas/$ID/cobro -d '{"accion":"confirmar"}' & done | sort | tr '\n' ' '; wait; echo
mysql -uroot salarying_dev -N -e "select 'registros_confirmados=',count(*),' saldo=',(select monto_pendiente from deudas where id=$ID) from registros_gasto where origen_deuda_id=$ID and firebase_uid='$U'"
echo "(esperado: un 200 y tres 409; 1 registro; saldo 4800)"

echo "## 1) Deuda con descuento directo que se salda: sus cobros siguen fuera de la caja"
reset
ID=$(nueva '{"nombre":"Letra final","tipo":"personal","monto_total":300,"monto_pendiente":150,"tasa_interes":0,"pago_minimo":200,"dia_pago":1,"descuento_directo":1}')
curl -s -H "$H" -H "$J" -X POST $B/user/deudas/$ID/cobro -d '{"accion":"confirmar"}' | py "import json,sys; d=json.load(sys.stdin); print('pago',d['pago_aplicado'],'saldo',d['nuevo_saldo'],'saldada',d['saldada'])"
sleep 1
curl -s -H "$H" "$B/user/meses/$Y/$M" | py "import json,sys; r=json.load(sys.stdin)['resumen']; print({k:r[k] for k in ['gastos_pagados','disponible_real','fijos_reales','remanente_real']})"
echo "(esperado: gastos_pagados 0, disponible_real 1500, fijos_reales 0)"

echo "## 5) Cobro del día 31 en mes corto: se pide el último día"
node -e "
const C=require('./backend/finanzas/cobros-descuento');
const d={descuento_directo:1,activa:1,monto_pendiente:5000,pago_minimo:200,dia_pago:31};
console.log('27-feb:',C.cobrosPendientes([d],new Map(),{anio:2027,mes:2,dia:27}).length,' 28-feb:',C.cobrosPendientes([d],new Map(),{anio:2027,mes:2,dia:28}).map(x=>x.dia_cobro));"

echo "## 6) Reactivar el seguimiento desde el editor de la deuda (PUT seguimiento_cobro)"
reset
ID=$(nueva '{"nombre":"Prestamo B","tipo":"auto","monto_total":6000,"monto_pendiente":5000,"tasa_interes":0,"pago_minimo":200,"dia_pago":1,"descuento_directo":1}')
curl -s -H "$H" -H "$J" -X POST $B/user/deudas/$ID/cobro -d '{"accion":"dejar_de_preguntar"}' >/dev/null
echo -n "con seguimiento apagado → cobros: "; curl -s -H "$H" $B/user/cobros-pendientes | py "import json,sys; print(len(json.load(sys.stdin)['cobros']))"
curl -s -o /dev/null -H "$H" -H "$J" -X PUT $B/deudas/$ID -d "{\"firebase_uid\":\"$U\",\"seguimiento_cobro\":1}"
echo -n "tras reactivar desde el editor → cobros: "; curl -s -H "$H" $B/user/cobros-pendientes | py "import json,sys; print(len(json.load(sys.stdin)['cobros']))"

echo "## 3) Migración única: conservar el salario ya registrado"
reset
mysql -uroot salarying_dev -e "
 update meses_financieros set salario_cobrado=NULL, ingreso_estimado=1500, ingreso_real=0 where firebase_uid='$U';
 update meses_financieros set ingreso_real=1620 where firebase_uid='$U' and mes=1;          -- el usuario registró 1620
 update meses_financieros set ingreso_real=1500 where firebase_uid='$U' and mes=2;          -- solo el estimado sellado por el bug
 delete from migraciones_aplicadas;"
echo "(reinicia el backend y revisa)"
