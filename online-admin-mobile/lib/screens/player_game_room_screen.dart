import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:online_lotto_mobile/screens/game_selection_screen.dart';
import 'package:online_lotto_mobile/services/api.dart' as player;
import 'package:online_lotto_mobile/services/session.dart' as player;
import '../services/api.dart' as admin;
import '../services/session.dart' as admin;

class PlayerGameRoomScreen extends StatefulWidget {
  const PlayerGameRoomScreen({super.key});
  @override
  State<PlayerGameRoomScreen> createState() => _PlayerGameRoomScreenState();
}

class _PlayerGameRoomScreenState extends State<PlayerGameRoomScreen> {
  late final player.Session session;
  final navigator = GlobalKey<NavigatorState>();

  @override
  void initState() {
    super.initState();
    final current = context.read<admin.Session>();
    player.Api.instance.useSession(server: admin.Api.instance.server, token: admin.Api.instance.token,
      onUnauthorized: () => admin.Api.instance.onUnauthorized?.call());
    session = player.Session()..user = current.user == null ? null : Map<String, dynamic>.from(current.user!);
  }

  @override
  void dispose() {
    session.dispose();
    player.Api.instance.useSession(server: admin.Api.instance.server, token: null);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ChangeNotifierProvider<player.Session>.value(
    value: session,
    child: NavigatorPopHandler(
      onPopWithResult: (_) => navigator.currentState?.pop(),
      child: Navigator(
        key: navigator,
        onGenerateRoute: (_) => MaterialPageRoute<void>(builder: (_) => GameSelectionScreen(
          showProfile: false, onExit: () => Navigator.of(context).pop())),
      ),
    ),
  );
}
