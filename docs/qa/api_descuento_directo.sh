B=localhost:3100; U=dd@test.com; H="Authorization: Bearer dev:$U"; J="Content-Type: application/json"
curl -s -H "$H" -H "$J" -X POST $B/user/reiniciar-datos -d '{"confirmacion":"BORRAR MIS DATOS"}' >/dev/null
curl -s -H "$H" -H "$J" -X POST $B/user/income -d '{"ingreso_neto_mensual":1500}' >/dev/null
curl -s -H "$H" -H "$J" -X POST $B/user/gastos-fijos -d '{"descripcion":"Alquiler","monto_mensual":400,"tipo":"vivienda","dia_pago":1}' >/dev/null
curl -s -H "$H" -H "$J" -X POST $B/user/estado-anual/generar -d '{"anio":2026}' >/dev/null
echo "# deuda con descuento directo"
curl -s -H "$H" -H "$J" -X POST $B/deudas -d '{"nombre":"Préstamo carro","tipo":"auto","monto_total":6000,"monto_pendiente":5000,"tasa_interes":12,"pago_minimo":200,"dia_pago":10,"dia_pago_2":25,"descuento_directo":1}' | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['id'], d['descuento_directo'])"
sleep 1
echo "# resumen del mes (debe ignorar la deuda: compromisos=400)"
curl -s -H "$H" "$B/user/meses/2026/12" | python3 -c "import json,sys; r=json.load(sys.stdin)['resumen']; print({k:r[k] for k in ['ingreso_estimado','fijos_estimados','remanente_estimado','compromisos_pendientes','disponible_real','disponible_proyectado','total_pendiente']})"
echo "# cobros pendientes"; curl -s -H "$H" $B/user/cobros-pendientes
ID=$(curl -s -H "$H" "$B/deudas" | python3 -c "import json,sys; print(json.load(sys.stdin)['deudas'][0]['id'])")
echo; echo "# posponer"; curl -s -H "$H" -H "$J" -X POST $B/user/deudas/$ID/cobro -d '{"accion":"posponer"}'
echo; echo "# pendientes tras posponer (debe estar vacío)"; curl -s -H "$H" $B/user/cobros-pendientes
mysql -uroot salarying_dev -e "update deudas set cobro_pospuesto_hasta = NOW() - INTERVAL 1 MINUTE where id=$ID"
echo; echo "# pendientes tras 12h (vuelve)"; curl -s -H "$H" $B/user/cobros-pendientes
echo; echo "# confirmar"; curl -s -H "$H" -H "$J" -X POST $B/user/deudas/$ID/cobro -d '{"accion":"confirmar"}'
echo; echo "# pendientes tras confirmar (vacío: el del 25 aún no toca)"; curl -s -H "$H" $B/user/cobros-pendientes
echo; echo "# confirmar otra vez el mismo (segundo cobro del mes aún no toca pero la regla solo limita a 2)"; 
echo "# resumen tras confirmar: la caja NO cambia"
curl -s -H "$H" "$B/user/meses/2026/12" | python3 -c "import json,sys; r=json.load(sys.stdin)['resumen']; print({k:r[k] for k in ['gastos_pagados','compromisos_pendientes','disponible_real','disponible_proyectado','fijos_reales','remanente_real']})"
curl -s -H "$H" "$B/deudas" | python3 -c "import json,sys; d=json.load(sys.stdin)['deudas'][0]; print('saldo', d['monto_pendiente'])"
curl -s -H "$H" "$B/user/dashboard" | python3 -c "import json,sys; d=json.load(sys.stdin); print({k:v for k,v in d.items() if 'dispon' in k})"
