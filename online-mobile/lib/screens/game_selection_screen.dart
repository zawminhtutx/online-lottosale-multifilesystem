import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../services/presence.dart';
import 'game_wallet_screen.dart';
import 'profile_screen.dart';
import 'online_players_screen.dart';
import 'big2_rooms_screen.dart';
import 'russian_rooms_screen.dart';
import 'shan_rooms_screen.dart';
import 'myanmar_rummy_rooms_screen.dart';

class GameSelectionScreen extends StatefulWidget {
  const GameSelectionScreen({super.key, this.showProfile = true, this.onExit});
  final bool showProfile;
  final VoidCallback? onExit;

  @override
  State<GameSelectionScreen> createState() => _GameSelectionScreenState();
}

class _GameSelectionScreenState extends State<GameSelectionScreen> with WidgetsBindingObserver {
  num? _points;
  bool _walletError = false;
  int _walletRequest = 0;
  final _presence = Presence(scope: 'game-room');

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _presence.start();
    _refreshWallet();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _presence.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) { _presence.start(); _refreshWallet(); }
    else if (state == AppLifecycleState.paused || state == AppLifecycleState.detached) { _presence.stop(); }
  }

  Future<void> _refreshWallet() async {
    final request = ++_walletRequest;
    try {
      final wallet = await Api.instance.get('/game-wallet') as Map;
      if (mounted && request == _walletRequest) setState(() { _points = wallet['balance'] as num?; _walletError = false; });
    } catch (_) {
      if (mounted && request == _walletRequest) setState(() { _points = null; _walletError = true; });
    }
  }

  Future<void> _open(Widget screen) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    if (mounted) await _refreshWallet();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(leading: widget.onExit == null ? null : BackButton(onPressed: widget.onExit), title: const Text('Game Room'), actions: [
      TextButton.icon(
        onPressed: () => _open(const GameWalletScreen()),
        icon: const Icon(Icons.account_balance_wallet_outlined),
        label: Text(_walletError ? 'Point —' : _points == null ? 'Point …' : '${context.watch<Session>().money(_points)} point'),
      ),
      if (widget.showProfile) TextButton.icon(
        onPressed: () => _open(const ProfileScreen()),
        icon: const CircleAvatar(radius: 16, child: Icon(Icons.person, size: 19)),
        label: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 72),
          child: Text(context.watch<Session>().name, maxLines: 1, overflow: TextOverflow.ellipsis)),
      ),
      const SizedBox(width: 4),
    ]),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(child: ListTile(
          leading: const CircleAvatar(child: Icon(Icons.account_balance_wallet)),
          title: const Text('Game point wallet'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => _open(const GameWalletScreen()),
        )),
        Card(child: ListTile(
          leading: const CircleAvatar(child: Icon(Icons.people)),
          title: const Text('Online ကစားသမားများ'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => _open(OnlinePlayersScreen(presence: _presence)),
        )),
        const SizedBox(height: 16),
        Text('Game ရွေးချယ်ပါ', style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 12),
        Card(color: const Color(0xffe1f4e8), child: ListTile(
          leading: const CircleAvatar(backgroundColor: Color(0xff176b46), child: Icon(Icons.style, color: Colors.white)),
          title: const Text('ရှမ်းကိုးမီး'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => _open(const ShanRoomsScreen()),
        )),
        // The house's second game. It is switched on by the admin, and the screen says so itself
        // when it is off, rather than the button being hidden and the player left wondering.
        Card(color: const Color(0xffe4edff), child: ListTile(
          leading: const CircleAvatar(backgroundColor: Color(0xff315bbb), child: Icon(Icons.filter_2, color: Colors.white)),
          title: const Text('Big 2'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => _open(const Big2RoomsScreen()),
        )),
        // The house's third game. There are no turns in it at all: one deal, everybody arranges
        // thirteen cards at once, then every hand is turned face up (docs/russian-plan.md).
        Card(color: const Color(0xffffefd9), child: ListTile(
          leading: const CircleAvatar(backgroundColor: Color(0xffad5b16), child: Icon(Icons.filter_3, color: Colors.white)),
          title: const Text('ရာရှင်'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => _open(const RussianRoomsScreen()),
        )),
        Card(color: const Color(0xfff1e5fa), child: ListTile(
          leading: const CircleAvatar(backgroundColor: Color(0xff7842a1), child: Icon(Icons.style, color: Colors.white)),
          title: const Text('ပိုကာ'), trailing: const Icon(Icons.chevron_right),
          onTap: () => _open(const MyanmarRummyRoomsScreen()),
        )),
      ],
    ),
  );
}
