import 'dart:async';
import 'package:flutter/material.dart';
import '../services/api.dart';
import 'shan_room_detail_screen.dart';
import 'online_players_screen.dart';
import 'game_wallet_screen.dart';

class ShanRoomsScreen extends StatefulWidget {
  const ShanRoomsScreen({super.key});
  @override
  State<ShanRoomsScreen> createState() => _ShanRoomsScreenState();
}

class _ShanRoomsScreenState extends State<ShanRoomsScreen> {
  List<dynamic> rooms = [], invites = [], players = [];
  bool loading = true;
  String? error;
  Timer? _timer;
  bool _acting = false;
  bool onlinePublic = false;
  bool gameAvailable = false;
  int _revision = 0;

  @override
  void initState() {
    super.initState();
    _reload();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (mounted && !_acting && ModalRoute.of(context)?.isCurrent == true &&
          WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
        _reload();
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _reload() async {
    final revision = ++_revision;
    try {
      final features = await Api.instance.get('/shan/features') as Map;
      final available = const bool.fromEnvironment('SHAN_LOCAL_GAME') || features['online_public_room'] == true;
      if (!mounted || revision != _revision) return;
      if (!available) {
        setState(() {
          gameAvailable = false;
          onlinePublic = false;
          error = null;
          loading = false;
        });
        return;
      }
      final result = await Future.wait([
        Api.instance.get('/shan/rooms'),
        Api.instance.get('/shan/invites'),
        Api.instance.get('/shan/online'),
      ]);
      if (!mounted || revision != _revision) return;
      setState(() {
        rooms = result[0] as List;
        invites = result[1] as List;
        players = result[2] as List;
        gameAvailable = true;
        onlinePublic = features['online_public_room'] == true;
        error = null;
        loading = false;
      });
    } catch (e) {
      if (mounted && revision == _revision) {
        setState(() {
          error = e is ApiException ? e.message : 'စာရင်းရယူ၍မရပါ';
          loading = false;
        });
      }
    }
  }

  Future<void> _action(Future<dynamic> Function() action) async {
    if (_acting) return;
    _acting = true;
    _revision++;
    try {
      await action();
      await _reload();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      _acting = false;
    }
  }

  void _invite(dynamic room) {
    showModalBottomSheet<void>(
      context: context,
      builder: (ctx) => SafeArea(
        child: players.isEmpty
            ? const Padding(
                padding: EdgeInsets.all(24),
                child: Text('Online ကစားသူ မရှိသေးပါ'),
              )
            : ListView(
                shrinkWrap: true,
                children: players
                    .map(
                      (p) => ListTile(
                        title: Text(
                          '${p['name_mm'] ?? p['name'] ?? p['username']}',
                        ),
                        subtitle: Text('@${p['username']}'),
                        trailing: TextButton(
                          child: const Text('ဖိတ်မည်'),
                          onPressed: () {
                            Navigator.pop(ctx);
                            _action(
                              () => Api.instance.post(
                                '/shan/rooms/${room['id']}/invites',
                                {'user_id': p['id']},
                              ),
                            );
                          },
                        ),
                      ),
                    )
                    .toList(),
              ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Game Room'),
      actions: [
        IconButton(onPressed: _reload, icon: const Icon(Icons.refresh)),
      ],
    ),
    floatingActionButton: !gameAvailable || error != null ? null : FloatingActionButton.extended(
      onPressed: () => _action(() => Api.instance.post('/shan/rooms', {})),
      icon: const Icon(Icons.add),
      label: const Text('Room ဖွဲ့မည်'),
    ),
    body: loading
        ? const Center(child: CircularProgressIndicator())
        : error != null
        ? Center(
            child: TextButton(
              onPressed: _reload,
              child: Text('$error — ပြန်စမ်းမည်'),
            ),
          )
        : !gameAvailable
        ? const Center(child: Text('Game Room ကို ဖွင့်မထားသေးပါ။ Admin ထံ ဆက်သွယ်ပါ။'))
        : ListView(
            padding: const EdgeInsets.only(bottom: 90),
            children: [
              ListTile(leading: const CircleAvatar(child: Icon(Icons.people)), title: const Text('Online ကစားသူများ'), trailing: const Icon(Icons.chevron_right), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OnlinePlayersScreen()))),
              ListTile(leading: const CircleAvatar(child: Icon(Icons.account_balance_wallet)), title: const Text('Game point wallet'), subtitle: const Text('ငွေ ၁၀၀ = ၁ point'), trailing: const Icon(Icons.chevron_right), onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const GameWalletScreen()))),
              if (const bool.fromEnvironment('SHAN_LOCAL_GAME') || onlinePublic) ListTile(
                leading: const CircleAvatar(child: Icon(Icons.groups)),
                title: const Text('အများသုံး Room'),
                subtitle: const Text('ဝင်ပြီး ကစားမည်'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () {
                  final navigator = Navigator.of(context);
                  _action(() async {
                    final local = const bool.fromEnvironment('SHAN_LOCAL_GAME');
                    final room = await Api.instance.post(local ? '/shan/local/public-room/join' : '/shan/public-room/join', {}) as Map;
                    if (!mounted) return;
                    await navigator.push(MaterialPageRoute(builder: (_) => ShanRoomDetailScreen(roomId: room['id'] as int, onlinePublic: !local)));
                  });
                },
              ),
              const ListTile(title: Text('ဖိတ်ကြားချက်များ')),
              if (invites.isEmpty)
                const ListTile(title: Text('ဖိတ်ကြားချက် မရှိသေးပါ')),
              ...invites.map(
                (i) => ListTile(
                  title: Text(
                    '${i['inviter_username']} က Room #${i['room_id']} သို့ ဖိတ်သည်',
                  ),
                  subtitle: Row(
                    children: [
                      TextButton(
                        onPressed: () => _action(
                          () => Api.instance.post(
                            '/shan/invites/${i['id']}/respond',
                            {'accept': true},
                          ),
                        ),
                        child: const Text('လက်ခံမည်'),
                      ),
                      TextButton(
                        onPressed: () => _action(
                          () => Api.instance.post(
                            '/shan/invites/${i['id']}/respond',
                            {'accept': false},
                          ),
                        ),
                        child: const Text('ငြင်းမည်'),
                      ),
                    ],
                  ),
                ),
              ),
              const Divider(),
              const ListTile(title: Text('ကျွန်ုပ်၏ Room များ')),
              if (rooms.isEmpty) const ListTile(title: Text('Room မရှိသေးပါ')),
              ...rooms.map(
                (r) => ListTile(
                  title: Text('Room #${r['id']}'),
                  onTap: () async {
                    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ShanRoomDetailScreen(roomId: r['id'] as int, onlinePublic: onlinePublic)));
                    if (mounted) _reload();
                  },
                  trailing: TextButton(
                    onPressed: () => _invite(r),
                    child: const Text('သူငယ်ချင်းဖိတ်မည်'),
                  ),
                ),
              ),
            ],
          ),
  );
}
