B=localhost:3100; U=ing@test.com; H="Authorization: Bearer dev:$U"; J="Content-Type: application/json"
curl -s -H "$H" -H "$J" -X POST $B/user/reiniciar-datos -d '{"confirmacion":"BORRAR MIS DATOS"}' >/dev/null
curl -s -H "$H" -H "$J" -X POST $B/user/income -d '{"ingreso_neto_mensual":1500}' >/dev/null
curl -s -H "$H" -H "$J" -X POST $B/user/gastos-fijos -d '{"descripcion":"Alquiler","monto_mensual":400,"tipo":"vivienda","dia_pago":1}' >/dev/null
curl -s -H "$H" -H "$J" -X POST $B/user/estado-anual/generar -d '{"anio":2026}' >/dev/null
show(){ curl -s -H "$H" "$B/user/meses/2026/12" | python3 -c "import json,sys; r=json.load(sys.stdin)['resumen']; print('  ', {k:r[k] for k in ['ingreso_real','ingreso_es_estimado','ingresos_extra_total','disponible_real']})"; }
echo "1) recién configurado:"; show
echo "2) edito un gasto fijo (recalcula estimados) -> no debe volverse 'cobrado':"
curl -s -H "$H" -H "$J" -X POST $B/user/gastos-fijos -d '{"descripcion":"Internet","monto_mensual":30,"tipo":"servicios"}' >/dev/null; sleep 1; show
echo "3) registro un ingreso extra de 120 (aún sin cobrar el salario):"
curl -s -H "$H" -H "$J" -X POST $B/user/ingresos-extra -d '{"monto":120,"fuente_nombre":"Freelance","fecha":"2026-12-10"}' >/dev/null; show
echo "4) registro que cobré el salario (1480):"
curl -s -H "$H" -H "$J" -X PATCH $B/user/meses/2026/12/ingreso -d '{"ingreso_real":1480}' >/dev/null; show
echo "5) otro extra de 50 -> el salario cobrado se conserva (1480+170):"
curl -s -H "$H" -H "$J" -X POST $B/user/ingresos-extra -d '{"monto":50,"fuente_nombre":"Venta","fecha":"2026-12-11"}' >/dev/null; show
echo "6) un mes futuro sigue como esperado:"
curl -s -H "$H" "$B/user/meses/2026/12" >/dev/null; curl -s -H "$H" "$B/user/meses/2027/1" | head -c 80; echo
mysql -uroot salarying_dev -e "select mes, ingreso_estimado, ingreso_real, salario_cobrado from meses_financieros where firebase_uid='$U' and mes in (1,11,12) order by mes"
