import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../services/mis_datos_service.dart';
import '../theme/app_theme.dart';

/// "Mi cuenta y privacidad": copiar mis datos y empezar de cero (con respaldo y deshacer).
class MiCuentaSection extends StatelessWidget {
  final String uid;
  final VoidCallback onReiniciado; // el llamador vuelve a la pantalla inicial
  const MiCuentaSection({super.key, required this.uid, required this.onReiniciado});

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      _fila(context, Icons.download_outlined, 'Copiar mis datos',
          'Todo lo que Salarying guarda de ti, en formato JSON', () => _exportar(context)),
      const SizedBox(height: 10),
      _fila(context, Icons.restart_alt, 'Empezar de cero',
          'Borra tus movimientos, deudas y presupuestos. Se guarda un respaldo para deshacerlo.',
          () => _empezarDeCero(context),
          color: AppTheme.danger),
    ]);
  }

  Widget _fila(BuildContext c, IconData i, String t, String s, VoidCallback f, {Color? color}) {
    return InkWell(
      onTap: f,
      borderRadius: BorderRadius.circular(10),
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppTheme.surface,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppTheme.border),
        ),
        child: Row(children: [
          Icon(i, color: color ?? AppTheme.textSecondary, size: 20),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(t, style: TextStyle(color: color ?? AppTheme.textPrimary, fontWeight: FontWeight.w600, fontSize: 13)),
              const SizedBox(height: 2),
              Text(s, style: TextStyle(color: AppTheme.textSecondary, fontSize: 11)),
            ]),
          ),
        ]),
      ),
    );
  }

  Future<void> _exportar(BuildContext context) async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      final json = await MisDatosService.exportarJson(uid);
      await Clipboard.setData(ClipboardData(text: json));
      messenger.showSnackBar(SnackBar(
          content: Text('Copiado ✓ (${(json.length / 1024).toStringAsFixed(0)} KB). Pégalo en un archivo para guardarlo.')));
    } catch (e) {
      messenger.showSnackBar(SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')), backgroundColor: AppTheme.danger));
    }
  }

  Future<void> _empezarDeCero(BuildContext context) async {
    final messenger = ScaffoldMessenger.of(context);
    Map<String, dynamic> prev;
    try {
      prev = await MisDatosService.vistaPrevia(uid);
    } catch (e) {
      messenger.showSnackBar(SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')), backgroundColor: AppTheme.danger));
      return;
    }
    final total = (prev['total'] as num?)?.toInt() ?? 0;
    if (!context.mounted) return;
    final ctrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          backgroundColor: AppTheme.surface,
          title: const Text('¿Empezar de cero?'),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(total == 0
                ? 'Tu cuenta ya está vacía.'
                : 'Se borrarán $total registros: ingresos, gastos, deudas, presupuestos y calendario. '
                  'Tu cuenta y tus ajustes se conservan. Guardamos un respaldo por si quieres deshacerlo.',
                style: TextStyle(color: AppTheme.textSecondary, fontSize: 13)),
            const SizedBox(height: 12),
            Text('Escribe ${MisDatosService.frase} para confirmar:',
                style: TextStyle(color: AppTheme.textPrimary, fontSize: 12, fontWeight: FontWeight.w600)),
            const SizedBox(height: 6),
            TextField(controller: ctrl, onChanged: (_) => setS(() {}), autofocus: true),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
            TextButton(
              onPressed: ctrl.text.trim() == MisDatosService.frase ? () => Navigator.pop(ctx, true) : null,
              style: TextButton.styleFrom(foregroundColor: AppTheme.danger),
              child: const Text('Borrar todo'),
            ),
          ],
        ),
      ),
    );
    if (ok != true) return;
    try {
      final n = await MisDatosService.reiniciar(uid);
      messenger.showSnackBar(SnackBar(
        content: Text('Listo: $n registros borrados. Respaldo guardado.'),
        action: SnackBarAction(
          label: 'Deshacer',
          onPressed: () async {
            try {
              await MisDatosService.restaurar(uid);
              messenger.showSnackBar(const SnackBar(content: Text('Datos restaurados ✓')));
              onReiniciado();
            } catch (e) {
              messenger.showSnackBar(SnackBar(
                  content: Text(e.toString().replaceFirst('Exception: ', '')), backgroundColor: AppTheme.danger));
            }
          },
        ),
        duration: const Duration(seconds: 10),
      ));
      onReiniciado();
    } catch (e) {
      messenger.showSnackBar(SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')), backgroundColor: AppTheme.danger));
    }
  }
}
