import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'package:online_lotto_mobile/screens/game_assets.dart';
import 'package:online_lotto_mobile/screens/game_selection_screen.dart';
import 'package:online_lotto_mobile/screens/game_rooms_shell.dart';
import 'package:online_lotto_mobile/services/api.dart' as player;
import 'package:online_lotto_mobile/services/session.dart' as player;
import '../services/api.dart' as admin;
import '../services/session.dart' as admin;

/// Master / agent Game Room: the same landscape game lobby and room flow as the
/// user app, embedded here with the admin session's token.
class PlayerGameRoomScreen extends StatefulWidget {
  const PlayerGameRoomScreen({super.key});
  @override
  State<PlayerGameRoomScreen> createState() => _PlayerGameRoomScreenState();
}

class _PlayerGameRoomScreenState extends State<PlayerGameRoomScreen> {
  late final player.Session session;
  final navigator = GlobalKey<NavigatorState>();
  bool _allowPop = false;
  bool _asking = false;

  @override
  void initState() {
    super.initState();
    // User-app screens load assets from this package when embedded in admin.
    configureGameAssets(package: 'online_lotto_mobile');
    final current = context.read<admin.Session>();
    player.Api.instance.useSession(
      server: admin.Api.instance.server,
      token: admin.Api.instance.token,
      onUnauthorized: () => admin.Api.instance.onUnauthorized?.call(),
    );
    session = player.Session()..user = current.user == null ? null : Map<String, dynamic>.from(current.user!);
    GameRoomsShell.lockLandscape();
  }

  @override
  void dispose() {
    session.dispose();
    player.Api.instance.useSession(server: admin.Api.instance.server, token: null);
    configureGameAssets(package: null);
    // The game screens raise this as they open; lower it here as well, so the dashboard can
    // never be left full width because a game screen went away without disposing normally.
    GameRoomsShell.fullBleed.value = false;
    // Tables hide the status bar. The admin dashboard is portrait with the bars back.
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    SystemChrome.setPreferredOrientations([
      DeviceOrientation.portraitUp,
      DeviceOrientation.portraitDown,
    ]);
    super.dispose();
  }

  /// Called after GameSelectionScreen already confirmed "ထွက်မယ်".
  void _exitGameRoom() {
    if (_allowPop) return;
    setState(() => _allowPop = true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) Navigator.of(context).pop();
    });
  }

  Future<void> _requestExitGameRoom() async {
    if (_allowPop || _asking) return;
    _asking = true;
    final ok = await GameRoomsShell.confirmLeave(context, message: 'Game Room မှ ထွက်မည်။');
    _asking = false;
    if (!ok || !mounted) return;
    _exitGameRoom();
  }

  @override
  Widget build(BuildContext context) => ChangeNotifierProvider<player.Session>.value(
    value: session,
    child: PopScope(
      canPop: _allowPop,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        await _requestExitGameRoom();
      },
      child: NavigatorPopHandler(
        onPopWithResult: (_) {
          final nav = navigator.currentState;
          if (nav != null && nav.canPop()) {
            nav.pop();
          } else {
            _requestExitGameRoom();
          }
        },
        child: Navigator(
          key: navigator,
          onGenerateRoute: (_) => MaterialPageRoute<void>(
            builder: (_) => GameSelectionScreen(
              showProfile: false,
              onExit: _exitGameRoom,
            ),
          ),
        ),
      ),
    ),
  );
}
