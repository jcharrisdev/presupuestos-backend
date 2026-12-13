import 'package:flutter/material.dart';
import 'theme/app_theme.dart';
import 'services/auth_service.dart';
import 'services/user_settings_service.dart';
import 'services/user_profile_service.dart';
import 'services/estado_anual_service.dart';
import 'services/api_client.dart';
import 'dart:convert';
import 'login_screen.dart';
import 'onboarding_screen.dart';
import 'tutorial_screen.dart';
import 'estado_financiero_anual_screen.dart';
import 'mes_detalle_screen.dart';
import 'deudas/deudas_screen.dart';
import 'perfil_financiero_screen.dart';
import 'shared_budgets_list_screen.dart';
import 'calendario.dart';
import 'invoice_scanner/invoice_history_screen.dart';
import 'dashboard_screen.dart';
import 'ventas_landing_screen.dart';
import 'patrimonio_screen.dart';
import 'objetivos_screen.dart';
import 'widgets/widgets.dart';
import 'widgets/mi_cuenta_section.dart';
import 'widgets/financiero/agregar_gasto_sheet.dart';
import 'gustitos/gustitos_screen.dart';
import 'eventos/eventos_screen.dart';
import 'services/theme_pref.dart';
import 'ia/ia_chat_screen.dart';
import 'ia/ia_diagnostico_sheet.dart';

class HomeShell extends StatefulWidget {
  final String firebaseUid;
  final String? displayName;
  final String? photoUrl;

  const HomeShell({
    Key? key,
    required this.firebaseUid,
    this.displayName,
    this.photoUrl,
  }) : super(key: key);

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _idx = 0;
  final Set<int> _initializedTabs = {0};
  int _epoch = 0; // cambia para reconstruir todas las pestañas desde cero
  bool _modoNegocio = false;
  String _periodo = 'mensual'; // 'mensual' | 'quincenal'
  bool _loadingSettings = true;
  bool _togglingNegocio = false;
  int _alertasCount = 0;
  int _facturasPendientes = 0;

  static const _mesesLabel = [
    '', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
    'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
  ];

  @override
  void initState() {
    super.initState();
    _cargarSettings();
  }

  Future<void> _cargarSettings() async {
    final uid = widget.firebaseUid;
    final (s, income) = await (
      UserSettingsService.get(uid),
      UserProfileService.getIncome(uid),
    ).wait;
    if (!mounted) return;
    setState(() {
      _modoNegocio = (s['modo_negocio'] as int? ?? 0) == 1;
      _periodo = s['periodo_preferido'] as String? ?? 'mensual';
      _loadingSettings = false;
    });

    _cargarAlertasCount();

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (income == null) {
        Navigator.push(context, MaterialPageRoute(
          builder: (_) => TutorialScreen(
            firebaseUid: uid,
            onDone: () {
              if (mounted) Navigator.push(context, MaterialPageRoute(
                builder: (_) => OnboardingScreen(
                  firebaseUid: uid,
                  onCompleted: _recargarTabs,
                ),
              ));
            },
          ),
        ));
      } else if (!TutorialScreen.isSeen(uid)) {
        Navigator.push(context, MaterialPageRoute(
          builder: (_) => TutorialScreen(firebaseUid: uid),
        ));
      }
    });
  }

  /// Reconstruye las pestañas ya abiertas (tras terminar el onboarding, el Mes
  /// se había intentado cargar sin ingreso y quedaba en error).
  void _recargarTabs() {
    if (!mounted) return;
    setState(() { _epoch++; });
    _cargarAlertasCount();
  }

  Future<void> _cargarAlertasCount() async {
    final now = DateTime.now();
    try {
      final al = await EstadoAnualService.getAlertas(
          widget.firebaseUid, anio: now.year, mes: now.month);
      final count = (al['alertas'] as List? ?? []).length;
      if (mounted) setState(() => _alertasCount = count);
    } catch (e) { debugPrint('[home_shell] no se pudo cargar contador de alertas: $e'); }
    // M2 — facturas escaneadas sin asignar
    try {
      final res = await ApiClient.get(
          '/invoice-scanner/invoices/pending-count?firebase_uid=${widget.firebaseUid}');
      if (res.statusCode == 200) {
        final n = (jsonDecode(res.body)['pendientes'] as num?)?.toInt() ?? 0;
        if (mounted) setState(() => _facturasPendientes = n);
      }
    } catch (e) { debugPrint('[home_shell] no se pudo cargar facturas pendientes: $e'); }
  }

  Future<void> _toggleNegocio(bool valor) async {
    setState(() => _togglingNegocio = true);
    final ok = await UserSettingsService.setModoNegocio(widget.firebaseUid, valor);
    if (mounted) setState(() {
      if (ok) _modoNegocio = valor;
      _togglingNegocio = false;
    });
  }

  Future<void> _abrirRegistroRapido(BuildContext context, DateTime now) async {
    final res = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => AgregarGastoSheet(
        firebaseUid: widget.firebaseUid,
        anio: now.year,
        mes: now.month,
      ),
    );
    if (res == true && _initializedTabs.contains(0)) {
      // Forzar recarga del tab Mes (idx 0) si está inicializado
      setState(() { _initializedTabs.remove(0); });
      Future.microtask(() => setState(() { _initializedTabs.add(0); }));
    }
  }

  /// Tras "empezar de cero" / "deshacer": vuelve a evaluar si hay perfil (onboarding) y recarga todo.
  void _reiniciarApp() {
    if (!mounted) return;
    setState(() { _idx = 0; _initializedTabs..clear()..add(0); _epoch++; });
    _cargarSettings();
  }

  Future<void> _logout() async {
    await AuthService.signOut();
    if (!mounted) return;
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (_) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    final uid  = widget.firebaseUid;
    final now  = DateTime.now();

    // D1 — modo diario: Mes Actual es el punto de entrada real (no el
    // resumen anual), con el Tab Gastos activo por defecto (initialTabIndex
    // 1) y su propio FAB "Registrar gasto" siempre visible.
    final List<Widget> screens = [
      MesDetalleScreen(
        firebaseUid: uid,
        anio: now.year,
        mes: now.month,
        label: _mesesLabel[now.month],
        initialTabIndex: 1,
      ),
      EstadoFinancieroAnualScreen(
        firebaseUid: uid,
        periodoInicial: _periodo,
        onPeriodoChanged: (p) {
          setState(() => _periodo = p);
          UserSettingsService.setPeriodo(uid, p);
        },
      ),
      DeudasScreen(firebaseUid: uid),
      _MasTab(
        firebaseUid: uid,
        displayName: widget.displayName,
        photoUrl: widget.photoUrl,
        modoNegocio: _modoNegocio,
        loadingSettings: _loadingSettings,
        togglingNegocio: _togglingNegocio,
        onToggleNegocio: _toggleNegocio,
        onLogout: _logout,
        onReiniciado: _reiniciarApp,
        facturasPendientes: _facturasPendientes,
      ),
    ];

    return Scaffold(
      body: IndexedStack(
        index: _idx,
        children: List.generate(screens.length, (i) =>
          _initializedTabs.contains(i)
              ? KeyedSubtree(key: ValueKey('tab$i-$_epoch'), child: screens[i])
              : const SizedBox.shrink()),
      ),
      // MesDetalleScreen (idx 0) ya tiene su propio FAB "Registrar gasto"
      // (ver CLAUDE.md: HomeShell no debe solaparlo). El Tab Estado (idx 1)
      // no tiene FAB propio, así que HomeShell le presta el de registro
      // rápido para que siempre haya una forma de agregar un gasto.
      floatingActionButton: (_idx == 1) ? FloatingActionButton(
        heroTag: 'fab_global',
        backgroundColor: AppTheme.primary,
        foregroundColor: AppTheme.background,
        onPressed: () => _abrirRegistroRapido(context, now),
        child: const Icon(Icons.add, size: 28),
      ) : null,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _idx,
        backgroundColor: AppTheme.surface,
        indicatorColor: AppTheme.primary.withValues(alpha: 0.15),
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        onDestinationSelected: (i) => setState(() { _idx = i; _initializedTabs.add(i); }),
        destinations: [
          NavigationDestination(
            icon: Badge.count(
              count: _alertasCount,
              isLabelVisible: _alertasCount > 0,
              backgroundColor: AppTheme.danger,
              child: const Icon(Icons.calendar_today_outlined),
            ),
            selectedIcon: Badge.count(
              count: _alertasCount,
              isLabelVisible: _alertasCount > 0,
              backgroundColor: AppTheme.danger,
              child: const Icon(Icons.calendar_today),
            ),
            label: 'Mes actual',
          ),
          const NavigationDestination(
            icon: Icon(Icons.bar_chart_outlined),
            selectedIcon: Icon(Icons.bar_chart_rounded),
            label: 'Estado',
          ),
          NavigationDestination(
            icon: Icon(Icons.credit_card_outlined),
            selectedIcon: Icon(Icons.credit_card),
            label: 'Deudas',
          ),
          NavigationDestination(
            icon: Icon(Icons.grid_view_outlined),
            selectedIcon: Icon(Icons.grid_view),
            label: 'Más',
          ),
        ],
      ),
    );
  }
}

// ── Tab "Más" ─────────────────────────────────────────────────────────────────

class _MasTab extends StatelessWidget {
  final String firebaseUid;
  final String? displayName;
  final String? photoUrl;
  final bool modoNegocio;
  final bool loadingSettings;
  final bool togglingNegocio;
  final ValueChanged<bool> onToggleNegocio;
  final VoidCallback onLogout;
  final VoidCallback onReiniciado;
  final int facturasPendientes;

  const _MasTab({
    required this.onReiniciado,
    required this.firebaseUid,
    this.displayName,
    this.photoUrl,
    required this.modoNegocio,
    required this.loadingSettings,
    required this.togglingNegocio,
    required this.onToggleNegocio,
    required this.onLogout,
    this.facturasPendientes = 0,
  });

  @override
  Widget build(BuildContext context) {
    final name    = displayName ?? firebaseUid;
    final initial = name.isNotEmpty ? name[0].toUpperCase() : '?';

    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        automaticallyImplyLeading: false,
        title: const Text('Salarying'),
        actions: [
          IconButton(
            icon: const Icon(Icons.logout, size: 20),
            onPressed: onLogout,
            tooltip: 'Cerrar sesión',
          ),
        ],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            // ── Header usuario ────────────────────────────────────────────
            Row(children: [
              CircleAvatar(
                radius: 22,
                backgroundColor: AppTheme.primary.withValues(alpha: 0.15),
                backgroundImage: photoUrl != null ? NetworkImage(photoUrl!) : null,
                child: photoUrl == null
                    ? Text(initial, style: const TextStyle(
                        color: AppTheme.primary, fontWeight: FontWeight.w700, fontSize: 18))
                    : null,
              ),
              const SizedBox(width: 14),
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Bienvenido',
                    style: TextStyle(color: AppTheme.textSecondary, fontSize: 12)),
                Text(
                  name.length > 24 ? '${name.substring(0, 24)}...' : name,
                  style: TextStyle(color: AppTheme.textPrimary,
                      fontWeight: FontWeight.w600, fontSize: 14),
                ),
              ]),
            ]),

            const SizedBox(height: 28),
            const SectionHeader('MÓDULOS'),
            const SizedBox(height: 14),

            // ── Grid de módulos ───────────────────────────────────────────
            GridView.count(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              crossAxisCount: 2,
              mainAxisSpacing: 12,
              crossAxisSpacing: 12,
              childAspectRatio: 1.6,
              children: [
                _ModuloCard(
                  icon: Icons.account_circle_outlined,
                  title: 'Perfil Financiero',
                  subtitle: 'Ingreso y gastos fijos',
                  color: AppTheme.success,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => PerfilFinancieroScreen(firebaseUid: firebaseUid),
                  )),
                ),
                _ModuloCard(
                  icon: Icons.group_outlined,
                  title: 'Compartido',
                  subtitle: 'Gastos con roles',
                  color: AppTheme.info,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => SharedBudgetsListScreen(firebaseUid: firebaseUid),
                  )),
                ),
                _ModuloCard(
                  icon: Icons.savings_outlined,
                  title: 'Ahorro y Metas',
                  subtitle: 'Objetivos financieros',
                  color: AppTheme.colorAhorro,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => ObjetivosScreen(firebaseUid: firebaseUid),
                  )),
                ),
                _ModuloCard(
                  icon: Icons.calendar_month_outlined,
                  title: 'Calendario',
                  subtitle: 'Pagos y vencimientos',
                  color: AppTheme.colorNoFijo,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => CalendarioScreen(firebaseUid: firebaseUid),
                  )),
                ),
                _ModuloCard(
                  icon: Icons.qr_code_scanner,
                  title: 'Facturas QR',
                  subtitle: 'Escanea recibos DGI',
                  color: AppTheme.primary,
                  badge: facturasPendientes,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => InvoiceHistoryScreen(firebaseUid: firebaseUid),
                  )),
                ),
                _ModuloCard(
                  icon: Icons.dashboard_outlined,
                  title: 'Dashboard',
                  subtitle: 'Resumen inteligente',
                  color: AppTheme.warning,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => DashboardScreen(firebaseUid: firebaseUid),
                  )),
                ),
                _ModuloCard(
                  icon: Icons.account_balance_wallet_outlined,
                  title: 'Patrimonio',
                  subtitle: 'Activos y pasivos',
                  color: AppTheme.info,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => PatrimonioScreen(firebaseUid: firebaseUid),
                  )),
                ),
                _ModuloCard(
                  icon: Icons.bolt,
                  title: 'Gustitos',
                  subtitle: 'Compras conscientes',
                  color: AppTheme.primary,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => GustitosScreen(firebaseUid: firebaseUid),
                  )),
                ),
                _ModuloCard(
                  icon: Icons.celebration_outlined,
                  title: 'Eventos',
                  subtitle: 'Vacaciones, bodas, metas',
                  color: AppTheme.colorAhorro,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => EventosScreen(
                      firebaseUid: firebaseUid,
                      anio: DateTime.now().year,
                    ),
                  )),
                ),
                _ModuloCard(
                  icon: Icons.auto_awesome,
                  title: 'Asesor IA',
                  subtitle: 'Preguntas en lenguaje natural',
                  color: AppTheme.primary,
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => IaChatScreen(firebaseUid: firebaseUid),
                  )),
                ),
                if (modoNegocio)
                  _ModuloCard(
                    icon: Icons.storefront_outlined,
                    title: 'Ventas',
                    subtitle: 'Productos y servicios',
                    color: AppTheme.success,
                    onTap: () => Navigator.push(context, MaterialPageRoute(
                      builder: (_) => VentasLandingScreen(firebaseUid: firebaseUid),
                    )),
                  ),
              ],
            ),

            const SizedBox(height: 28),
            const SectionHeader('MI CUENTA Y PRIVACIDAD'),
            const SizedBox(height: 12),
            MiCuentaSection(uid: firebaseUid, onReiniciado: onReiniciado),

            const SizedBox(height: 28),
            const SectionHeader('MODO DE USO'),
            const SizedBox(height: 12),

            // ── Toggle negocio ────────────────────────────────────────────
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              decoration: BoxDecoration(
                color: AppTheme.surface,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(
                  color: modoNegocio
                      ? AppTheme.success.withValues(alpha: 0.4)
                      : AppTheme.border,
                ),
              ),
              child: Row(children: [
                Icon(
                  modoNegocio ? Icons.storefront_outlined : Icons.person_outline,
                  color: modoNegocio ? AppTheme.success : AppTheme.textSecondary,
                  size: 22,
                ),
                const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(
                    modoNegocio ? 'Modo Negocio activo' : 'Solo finanzas personales',
                    style: TextStyle(
                      color: modoNegocio ? AppTheme.success : AppTheme.textPrimary,
                      fontSize: 14, fontWeight: FontWeight.w600,
                    ),
                  ),
                  Text(
                    modoNegocio
                        ? 'Ventas y servicios habilitados'
                        : '¿Tienes un negocio? Actívalo aquí',
                    style: TextStyle(color: AppTheme.textSecondary, fontSize: 12),
                  ),
                ])),
                togglingNegocio || loadingSettings
                    ? const SizedBox(width: 36, height: 20,
                        child: Center(child: SizedBox(width: 16, height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2,
                                color: AppTheme.success))))
                    : Switch(
                        value: modoNegocio,
                        activeColor: AppTheme.success,
                        onChanged: onToggleNegocio,
                      ),
              ]),
            ),

            const SizedBox(height: 28),
            const SectionHeader('APARIENCIA'),
            const SizedBox(height: 12),
            // ── Toggle tema claro/oscuro ──────────────────────────────────
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              decoration: BoxDecoration(
                color: AppTheme.surface,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: AppTheme.border),
              ),
              child: Row(children: [
                Icon(AppTheme.isDark ? Icons.dark_mode_outlined : Icons.light_mode_outlined,
                    color: AppTheme.primary, size: 22),
                const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(AppTheme.isDark ? 'Tema oscuro' : 'Tema claro',
                      style: TextStyle(color: AppTheme.textPrimary, fontSize: 14, fontWeight: FontWeight.w600)),
                  Text('Cambia la apariencia entre claro y oscuro',
                      style: TextStyle(color: AppTheme.textSecondary, fontSize: 12)),
                ])),
                Switch(
                  value: AppTheme.isDark,
                  activeColor: AppTheme.primary,
                  onChanged: (v) => ThemePref.set(v),
                ),
              ]),
            ),
            const SizedBox(height: 20),
          ]),
        ),
      ),
    );
  }
}

class _ModuloCard extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  final Color color;
  final VoidCallback onTap;
  final int badge;

  const _ModuloCard({
    required this.icon, required this.title, required this.subtitle,
    required this.color, required this.onTap, this.badge = 0,
  });

  @override
  Widget build(BuildContext context) => GestureDetector(
    onTap: onTap,
    child: Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTheme.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppTheme.border),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
          Container(
            width: 32, height: 32,
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Icon(icon, color: color, size: 17),
          ),
          if (badge > 0)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
              decoration: BoxDecoration(
                color: AppTheme.danger,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text('$badge',
                  style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700)),
            ),
        ]),
        Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: TextStyle(
              color: AppTheme.textPrimary, fontWeight: FontWeight.w600, fontSize: 12)),
          Text(subtitle, style: TextStyle(
              color: AppTheme.textSecondary, fontSize: 10)),
        ]),
      ]),
    ),
  );
}
