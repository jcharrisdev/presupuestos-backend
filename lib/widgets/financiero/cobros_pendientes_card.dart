import 'package:flutter/material.dart';
import '../../services/deudas_service.dart';
import '../../theme/app_theme.dart';
import '../../utils/money.dart';

/// "Hoy corresponde el descuento de tu préstamo. ¿El banco realizó el cobro?"
///
/// Solo aparece cuando hay un descuento directo que ya tocaba y aún no se confirmó.
/// Nada se marca como pagado automáticamente: el usuario confirma, o lo pospone
/// (el servidor vuelve a preguntar en 12 h), o deja de recibir la pregunta.
class CobrosPendientesCard extends StatefulWidget {
  final String uid;
  final VoidCallback? onChanged;
  const CobrosPendientesCard({super.key, required this.uid, this.onChanged});

  @override
  State<CobrosPendientesCard> createState() => _CobrosPendientesCardState();
}

class _CobrosPendientesCardState extends State<CobrosPendientesCard> {
  List<Map<String, dynamic>> _cobros = [];
  final Set<int> _ocupados = {};

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  Future<void> _cargar() async {
    try {
      final c = await DeudasService.cobrosPendientes(widget.uid);
      if (mounted) setState(() => _cobros = c);
    } catch (_) {/* sin conexión: simplemente no se muestra */}
  }

  Future<void> _responder(Map<String, dynamic> c, String accion) async {
    final id = (c['deuda_id'] as num).toInt();
    setState(() => _ocupados.add(id));
    final messenger = ScaffoldMessenger.of(context);
    try {
      final r = await DeudasService.responderCobro(widget.uid, id, accion);
      if (accion == 'confirmar') {
        final saldo = Money.fmt((r['nuevo_saldo'] as num).toDouble());
        messenger.showSnackBar(SnackBar(
          content: Text('Registrado ✓ · ${c['nombre']} ahora debe $saldo'),
          backgroundColor: AppTheme.surfaceAlt,
        ));
        widget.onChanged?.call();
      } else if (accion == 'posponer') {
        messenger.showSnackBar(const SnackBar(
            content: Text('Listo, te vuelvo a preguntar en 12 horas.')));
      } else {
        messenger.showSnackBar(const SnackBar(
            content: Text('No volveré a preguntarte por este descuento. Puedes reactivarlo editando la deuda.')));
      }
      await _cargar();
    } catch (e) {
      messenger.showSnackBar(SnackBar(
          content: Text(e.toString().replaceFirst('Exception: ', '')),
          backgroundColor: AppTheme.danger));
    } finally {
      if (mounted) setState(() => _ocupados.remove(id));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_cobros.isEmpty) return const SizedBox.shrink();
    return Column(
      children: [
        for (final c in _cobros) ...[
          _tarjeta(c),
          const SizedBox(height: 12),
        ],
      ],
    );
  }

  Widget _tarjeta(Map<String, dynamic> c) {
    final id = (c['deuda_id'] as num).toInt();
    final ocupado = _ocupados.contains(id);
    final monto = Money.fmt((c['monto'] as num).toDouble());
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTheme.primary.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppTheme.primary.withValues(alpha: 0.4)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Icon(Icons.account_balance_outlined, color: AppTheme.primary, size: 18),
          const SizedBox(width: 8),
          Expanded(
            child: Text('Hoy corresponde el descuento de ${c['nombre']} ($monto)',
                style: TextStyle(
                    color: AppTheme.textPrimary, fontSize: 14, fontWeight: FontWeight.w700)),
          ),
        ]),
        const SizedBox(height: 4),
        Text('¿Ya te lo cobraron?',
            style: TextStyle(color: AppTheme.textSecondary, fontSize: 12)),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(
            child: ElevatedButton(
              onPressed: ocupado ? null : () => _responder(c, 'confirmar'),
              child: ocupado
                  ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Text('Sí, ya lo cobraron'),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: OutlinedButton(
              onPressed: ocupado ? null : () => _responder(c, 'posponer'),
              child: const Text('Todavía no'),
            ),
          ),
        ]),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(
            onPressed: ocupado ? null : () => _responder(c, 'dejar_de_preguntar'),
            style: TextButton.styleFrom(foregroundColor: AppTheme.textMuted),
            child: const Text('No volver a preguntar', style: TextStyle(fontSize: 11)),
          ),
        ),
      ]),
    );
  }
}
