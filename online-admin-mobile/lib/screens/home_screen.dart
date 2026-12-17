import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/api.dart';
import '../services/format.dart';
import '../services/live.dart';
import '../services/responsive.dart';
import '../services/session.dart';
import '../widgets/common.dart';
import 'accounts_screen.dart';
import 'commissions_screen.dart';
import 'prize_assign_screen.dart';
import 'prize_rates_screen.dart';
import 'profile_screen.dart';
import 'report_screen.dart';
import 'slip_cancel_requests_screen.dart';
import 'slips_screen.dart';
import 'terms_screen.dart';
import 'wallet_requests_screen.dart';
import 'wallet_transfer_screen.dart';
import 'active_terms_screen.dart';
import 'purchase_terms_screen.dart';
import 'settings_screen.dart';
import 'shan_bot_settings_screen.dart';
import 'game_point_vouchers_screen.dart';
import 'big2_screen.dart';
import 'boogyi_screen.dart';
import 'russian_screen.dart';
import 'rummy_admin_screen.dart';
import 'game_room_screen.dart';
import 'wallet_report_screen.dart';
import 'player_game_room_screen.dart';

class _Tile {
  final String label;
  final IconData icon;
  final Color color;
  final WidgetBuilder builder;
  final bool requests;
  const _Tile(this.label, this.icon, this.color, this.builder, {this.requests = false});
}

String _membershipDate(Object? value, {bool expires = false}) {
  final start = parseDate(value);
  if (start == null) return '-';
  final date = expires
      ? DateTime(start.year + 1, start.month, start.day)
      : start;
  return '${date.day.toString().padLeft(2, '0')}-${date.month.toString().padLeft(2, '0')}-${date.year}';
}

class _MembershipDateBadge extends StatelessWidget {
  const _MembershipDateBadge({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: .16),
          borderRadius: BorderRadius.circular(8),
        ),
        child: Text(
          '$label: $value',
          style: const TextStyle(
            color: Colors.white,
            fontSize: 11,
            fontWeight: FontWeight.w700,
          ),
        ),
      );
}

// Admin opens master accounts and nothing else. A master runs its own book and its own agents and
// users. An agent sees only its own users.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

// The admin opens master accounts and the system-wide pages (the money report and the game point
// cards) — nothing of a master's book. Same split as the dashboard sidebar (public/admin/js/app.js).
const _adminTiles = {'Masters', 'ထိုးသား၊ ဒိုင်များ', 'ရှမ်းကိုးမီး', 'ဘစ်ဂျူး', 'ဘူကြီး', 'ရာရှင်', 'ပိုကာ', 'ဂိမ်းပွိုင့်\nငွေစာရင်း', 'ဂိမ်းပွိုင့် ကဒ်'};
// Game point cards are printed money: the admin prints them, and so does a master the admin has
// switched on (Session.sellsPointCards).
const _pointCardTiles = {'ဂိမ်းပွိုင့် ကဒ်'};
// These tiles are only shown to master (book) accounts.
const _bookTiles = {'အလျော်အဆ', 'အဝယ်'};
// An agent has no agents under it; ကော်မရှင် stays — it sets its own users'.
// အပါတ်စဥ် is the book's own: a master opens and runs the terms, and an agent only sells into them
// (အရောင်း → အပါတ်စဥ်ရွေးရန်), so the agent's dashboard does not carry it.
const _notForAgent = {'အပါတ်စဥ်'};
// The admin's alone: opening master accounts, and the game room the whole system shares.
const _adminOnlyTiles = {'Masters', 'Admins', 'ရှမ်းကိုးမီး', 'ဘစ်ဂျူး', 'ဘူကြီး', 'ရာရှင်', 'ပိုကာ'};

// Does this role open the tile? Written as statements, and outside the screen so the role split can
// be tested on its own: an `if ... else` inside a list literal binds its `else` to the nearest inner
// `if`, which once handed the admin every master tile and handed the masters none at all.
bool showsTile(Session session, String label) {
  if (session.isAdmin) return _adminTiles.contains(label);
  if (_adminOnlyTiles.contains(label)) return false;
  if (_pointCardTiles.contains(label)) return session.sellsPointCards;
  if (_bookTiles.contains(label)) return session.isBook;
  if (_notForAgent.contains(label)) return !session.isAgent;
  return true;
}

// Every dashboard tile, in the order they are laid out; showsTile() picks the role's own.
final _allTiles = <_Tile>[
  _Tile('အရောင်း', Icons.point_of_sale, const Color(0xFF7C3AED), (_) => const ActiveTermsScreen()),
  _Tile('အဝယ်', Icons.shopping_bag_outlined, const Color(0xFF0E7490), (_) => const PurchaseTermsScreen()),
  _Tile('အပါတ်စဥ်', Icons.event_note, const Color(0xFF4338CA), (_) => const TermsScreen()),
  _Tile('စလစ်များ', Icons.receipt_long, const Color(0xFF10B981), (_) => const SlipsScreen()),
  _Tile('စာရင်းများ', Icons.bar_chart, const Color(0xFFEF4444), (_) => const ReportScreen()),
  _Tile('ငွေစာရင်း', Icons.account_balance_wallet_outlined, const Color(0xFF059669), (_) => const _WalletActionsScreen(), requests: true),
  _Tile('ဂိမ်းပွိုင့်\nငွေစာရင်း', Icons.casino_outlined, const Color(0xFF1D4ED8), (_) => const WalletReportScreen()),
  _Tile('ဂိမ်းပွိုင့် ကဒ်', Icons.qr_code_2, const Color(0xFF9333EA), (_) => const GamePointVouchersScreen()),
  _Tile('ထိုးသား၊ ဒိုင်များ', Icons.groups, const Color(0xFF0EA5E9), (_) => const _PlayerDealerAccountsScreen()),
  _Tile('ကော်မရှင်', Icons.percent, const Color(0xFFD97706), (_) => const CommissionsScreen()),
  _Tile('အလျော်အဆ', Icons.emoji_events, const Color(0xFFCA8A04), (_) => const PrizeRatesScreen()),
  _Tile('အလျော်အဆတွဲ', Icons.link, const Color(0xFF7C3AED), (_) => const PrizeAssignScreen()),
  _Tile('ရှမ်းကိုးမီး', Icons.casino, const Color(0xFF15803D), (_) => const GameRoomScreen()),
  _Tile('ဘစ်ဂျူး', Icons.filter_2, const Color(0xFF0F766E), (_) => const Big2Screen()),
  _Tile('ဘူကြီး', Icons.style_outlined, const Color(0xFF1D4ED8), (_) => const BoogyiScreen()),
  _Tile('ရာရှင်', Icons.filter_3, const Color(0xFF115E59), (_) => const RussianScreen()),
  _Tile('ပိုကာ', Icons.style, const Color(0xFF9A3412), (_) => const RummyAdminScreen()),
  _Tile('Masters', Icons.workspace_premium, const Color(0xFFBE185D), (_) => const AccountsScreen(role: 'master')),
  _Tile('Admins', Icons.admin_panel_settings, const Color(0xFF7C3AED), (_) => const AccountsScreen(role: 'admin')),
];

// The labels of the tiles a role sees — the dashboard grid, and what the role-split test checks.
List<String> dashboardTileLabels(Session session) =>
    [for (final t in _allTiles) if (showsTile(session, t.label)) t.label];

class _HomeScreenState extends State<HomeScreen> {
  static List<_Tile> _tilesFor(Session session) => [for (final t in _allTiles) if (showsTile(session, t.label)) t];

  Map<String, dynamic>? overview;
  int pending = 0;
  int slipPending = 0;
  String? error;
  final _stops = <void Function()>[];

  @override
  void initState() {
    super.initState();
    _load();
    _stops.add(Live.instance.listen('wallet-requests', (_) => _loadPending()));
    _stops.add(Live.instance.listen('slip-cancel-requests', (_) => _loadPending()));
  }

  @override
  void dispose() {
    for (final s in _stops) {
      s();
    }
    super.dispose();
  }

  Future<void> _loadPending() async {
    try {
      final r = await Api.instance.get('/wallet-requests/pending-count') as Map;
      if (mounted) setState(() => pending = asInt(r['count']));
    } catch (_) {}
    try {
      final r = await Api.instance.get('/slip-cancel-requests/pending-count') as Map;
      if (mounted) setState(() => slipPending = asInt(r['count']));
    } catch (_) {}
  }

  Future<void> _load() async {
    try {
      final o = Map<String, dynamic>.from(await Api.instance.get('/reports/overview') as Map);
      if (mounted) setState(() => overview = o);
      error = null;
    } catch (e) {
      if (mounted) setState(() => error = '$e');
    }
    await _loadPending();
  }

  Future<void> _open(_Tile t) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: t.builder));
    _load();
  }

  Future<void> _logout() async {
    if (await confirm(context, 'ထွက်မှာလား?', ok: 'ထွက်ရန်') && mounted) await context.read<Session>().logout();
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<Session>();
    final o = overview;
    int count(String role, String key) =>
        asInt(((o?['accounts'] as List?) ?? const []).cast<Map>().where((a) => a['role'] == role).map((a) => a[key]).firstOrNull);
    int terms(String status) =>
        asInt(((o?['terms'] as List?) ?? const []).cast<Map>().where((a) => a['status'] == status).map((a) => a['count']).firstOrNull);
    final accountOpenedAt = session.user?['created_at'];
    return Scaffold(
      appBar: AppBar(
        title: const SizedBox.shrink(),
        actions: [
          if (session.isAdmin)
            IconButton(
              icon: const Icon(Icons.style),
              tooltip: 'ရှမ်းကိုးမီး Bot Settings',
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ShanBotSettingsScreen())),
            ),
          if (!session.isAdmin)
            Stack(
              clipBehavior: Clip.none,
              children: [
                IconButton(
                  icon: const Icon(Icons.delete_sweep_outlined),
                  tooltip: 'စလစ်ဖျက်ရန် Requests',
                  onPressed: () async {
                    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SlipCancelRequestsScreen()));
                    _load();
                  },
                ),
                if (slipPending > 0)
                  Positioned(
                    top: 6,
                    right: 6,
                    child: IgnorePointer(
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                        decoration: BoxDecoration(color: Colors.red, borderRadius: BorderRadius.circular(20)),
                        child: Text(
                          slipPending > 99 ? '99+' : '$slipPending',
                          style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w800),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          if (session.isMaster)
            IconButton(
              icon: const Icon(Icons.settings_outlined),
              tooltip: 'Settings',
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SettingsScreen())),
            ),
          // Masters and agents enter the player Game Room from here; the admin-only dashboard
          // tiles are for configuring the house's games, not for joining one.
          if (session.isMaster || session.isAgent)
            IconButton(
              icon: const Icon(Icons.sports_esports_outlined),
              tooltip: 'Game Room',
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PlayerGameRoomScreen())),
            ),
          IconButton(
            icon: const Icon(Icons.account_circle),
            tooltip: 'Profile',
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ProfileScreen())),
          ),
          IconButton(icon: const Icon(Icons.logout), tooltip: 'ထွက်ရန်', onPressed: _logout),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(14), children: [
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              gradient: LinearGradient(colors: lookFor(session.role).header),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const Icon(Icons.admin_panel_settings, color: Colors.white70),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(session.name, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 16)),
                      if (session.isMaster) ...[
                        const SizedBox(height: 6),
                        Wrap(
                          spacing: 6,
                          runSpacing: 4,
                          children: [
                            _MembershipDateBadge(label: 'Start Date', value: _membershipDate(accountOpenedAt)),
                            _MembershipDateBadge(label: 'End Date', value: _membershipDate(accountOpenedAt, expires: true)),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
                if (error != null) const Icon(Icons.cloud_off, color: Colors.orangeAccent, size: 18),
              ]),
              if (!session.isAdmin) ...[
                const SizedBox(height: 12),
                const Text('ယနေ့ အရောင်း', style: TextStyle(color: Colors.white70, fontSize: 12.5)),
                Text('${session.money(asInt(o?['today']?['sales']))} ကျပ်',
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w900, fontSize: 26)),
                Text('စလစ် ${session.money(asInt(o?['today']?['tickets']))}', style: const TextStyle(color: Colors.white70)),
              ] else ...[
                const SizedBox(height: 8),
                const Text('မာစတာ အကောင့်ဖွင့်ရန်', style: TextStyle(color: Colors.white70, fontSize: 13)),
              ],
            ]),
          ),
          const SizedBox(height: 10),
          Row(children: [
            if (session.isAdmin)
              _Stat('Masters', '${count('master', 'count')}', sub: '${session.money(count('master', 'balance'))} Ks')
            else ...[
              if (!session.isAgent) ...[
                _Stat('Agents', '${count('agent', 'count')}', sub: '${session.money(count('agent', 'balance'))} Ks', small: session.isDownline),
                const SizedBox(width: 8),
              ],
              _Stat('Users', '${count('user', 'count')}', sub: '${session.money(count('user', 'balance'))} Ks', small: session.isDownline),
              const SizedBox(width: 8),
              _Stat('ဖွင့်ထား', '${terms('open')}', sub: 'အပါတ်စဥ်', small: session.isDownline),
            ],
          ]),
          const SizedBox(height: 14),
          LayoutBuilder(builder: (ctx, constraints) {
            final cols = Responsive.columnsForWidth(constraints.maxWidth, idealCellWidth: 170, minCount: 2, maxCount: 5);
            return GridView.count(
              crossAxisCount: cols,
              mainAxisSpacing: 12,
              crossAxisSpacing: 12,
              childAspectRatio: 1.15,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              children: [for (final t in _tilesFor(session)) _TileCard(tile: t, badge: t.requests ? pending : 0, onTap: () => _open(t))],
            );
          }),
        ]),
      ),
    );
  }
}

class _WalletActionsScreen extends StatelessWidget {
  const _WalletActionsScreen();

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('ငွေစာရင်း')),
    body: ListView(padding: const EdgeInsets.all(14), children: [
      ListTile(
        leading: const CircleAvatar(child: Icon(Icons.swap_vert_circle)),
        title: const Text('ငွေသွင်း/ထုတ် တောင်းဆိုမှု'),
        subtitle: const Text('ငွေဖြည့် / ငွေထုတ် တောင်းဆိုမှုများကို အတည်ပြုမည်'),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const WalletRequestsScreen())),
      ),
      const Divider(),
      ListTile(
        leading: const CircleAvatar(child: Icon(Icons.swap_horiz)),
        title: const Text('ငွေ Transfer'),
        subtitle: const Text('လက်ကျန်ကို ထည့်ပေးထားသော ငွေအတိုင်း ပြန်ညှိမည်'),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const WalletTransferScreen())),
      ),
    ]),
  );
}

class _PlayerDealerAccountsScreen extends StatelessWidget {
  const _PlayerDealerAccountsScreen();

  Future<void> _pick(BuildContext context) async {
    final choice = await showModalBottomSheet<String>(
      context: context,
      builder: (sheet) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(
            leading: const Icon(Icons.person_add_alt_1),
            title: const Text('ထိုးသား ဖန်တီးမည်'),
            onTap: () => Navigator.pop(sheet, 'user'),
          ),
          if (context.read<Session>().isMaster || context.read<Session>().isAdmin)
            ListTile(
              leading: const Icon(Icons.support_agent),
              title: const Text('လက်ခွဲ ဖန်တီးမည်'),
              onTap: () => Navigator.pop(sheet, 'agent'),
            ),
        ]),
      ),
    );
    if (choice != null && context.mounted) {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => AccountsScreen(role: choice)));
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('ထိုးသား၊ ဒိုင်များ'),
      actions: [IconButton(icon: const Icon(Icons.add), tooltip: 'အသစ်', onPressed: () => _pick(context))],
    ),
    body: ListView(padding: const EdgeInsets.all(14), children: [
      ListTile(
        leading: const Icon(Icons.groups),
        title: const Text('ထိုးသား၊ ဒိုင် စာရင်း'),
        subtitle: const Text('ထိုးသားနှင့် ဒိုင် account များကို ကြည့်/ပြင်မည်'),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AccountsScreen(role: 'user'))),
      ),
      if (context.read<Session>().isMaster || context.read<Session>().isAdmin)
        ListTile(
          leading: const Icon(Icons.support_agent),
          title: const Text('လက်ခွဲ စာရင်း'),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AccountsScreen(role: 'agent'))),
        ),
    ]),
  );
}

class _Stat extends StatelessWidget {
  final String label;
  final String value;
  final String? sub;
  final bool small; // a master / agent dashboard: the count cards sit in one row
  const _Stat(this.label, this.value, {this.sub, this.small = false});

  @override
  Widget build(BuildContext context) => Expanded(
        child: Container(
          padding: EdgeInsets.all(small ? 7 : 10),
          decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12), border: Border.all(color: Colors.grey.shade200)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: TextStyle(color: Colors.grey[600], fontSize: small ? 11 : 12)),
            Text(value, style: TextStyle(fontWeight: FontWeight.w900, fontSize: small ? 15 : 20)),
            if (sub != null) FittedBox(child: Text(sub!, style: TextStyle(color: Colors.grey[600], fontSize: small ? 10.5 : 11.5))),
          ]),
        ),
      );
}

class _TileCard extends StatelessWidget {
  final _Tile tile;
  final int badge;
  final VoidCallback onTap;
  const _TileCard({required this.tile, required this.badge, required this.onTap});

  @override
  Widget build(BuildContext context) => Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: onTap,
          child: Container(
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), border: Border.all(color: Colors.grey.shade200)),
            child: Stack(children: [
              Center(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Container(
                    padding: const EdgeInsets.all(13),
                    decoration: BoxDecoration(color: tile.color.withValues(alpha: .12), shape: BoxShape.circle),
                    child: Icon(tile.icon, color: tile.color, size: 28),
                  ),
                  const SizedBox(height: 8),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    child: Text(tile.label, textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
                  ),
                ]),
              ),
              if (badge > 0)
                Positioned(
                  top: 10,
                  right: 10,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(color: Colors.red, borderRadius: BorderRadius.circular(20)),
                    child: Text('$badge', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800)),
                  ),
                ),
            ]),
          ),
        ),
      );
}
