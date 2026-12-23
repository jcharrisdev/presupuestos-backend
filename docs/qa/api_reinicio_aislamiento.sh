B=localhost:3100
for U in a@test.com b@test.com; do
  H="Authorization: Bearer dev:$U"; J="Content-Type: application/json"
  curl -s -H "$H" -H "$J" -X POST $B/user/income -d '{"ingreso_neto_mensual":1500}' >/dev/null
  curl -s -H "$H" -H "$J" -X POST $B/user/gastos-fijos -d '{"descripcion":"Alquiler","monto_mensual":400,"tipo":"vivienda","dia_pago":1}' >/dev/null
  curl -s -H "$H" -H "$J" -X POST $B/user/gastos-fijos -d '{"descripcion":"Préstamo carro","monto_mensual":150,"tipo":"deuda","es_deuda":1,"dia_pago":15}' >/dev/null
  curl -s -H "$H" -H "$J" -X POST $B/user/estado-anual/generar -d '{"anio":2026}' | head -c 150; echo
done
for U in a@test.com b@test.com; do echo "== $U"; curl -s -H "Authorization: Bearer dev:$U" "$B/user/reiniciar-datos/vista-previa"; echo; done
