import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/session.dart';
import '../services/presence.dart';
import 'game_wallet_screen.dart';
import 'profile_screen.dart';
import 'online_players_screen.dart';
import 'big2_rooms_screen.dart';
import 'boogyi_rooms_screen.dart';
import 'russian_rooms_screen.dart';
import 'shan_rooms_screen.dart';
import 'myanmar_rummy_rooms_screen.dart';
import 'game_assets.dart';
import 'game_rooms_shell.dart';
import 'player_avatars.dart';

class GameSelectionScreen extends StatefulWidget {
  const GameSelectionScreen({super.key, this.showProfile = true, this.onExit});
  final bool showProfile;
  final VoidCallback? onExit;

  @override
  State<GameSelectionScreen> createState() => _GameSelectionScreenState();
}

class _GameTile {
  const _GameTile({
    required this.title,
    required this.image,
    required this.color,
    required this.open,
  });
  final String title;
  final String image;
  final Color color;
  final Widget Function() open;
}

class _GameSelectionScreenState extends State<GameSelectionScreen>
    with WidgetsBindingObserver {
  num? _points;
  bool _walletError = false;
  int _walletRequest = 0;
  final _presence = Presence(scope: 'game-room');

  static final _games = <_GameTile>[
    _GameTile(
      title: 'ရှမ်းကိုးမီး',
      image: 'assets/games/shan.jpg',
      color: const Color(0xff176b46),
      open: () => const ShanRoomsScreen(),
    ),
    _GameTile(
      title: 'ဘူကြီး',
      image: 'assets/games/boogyi.jpg',
      color: const Color(0xff315bbb),
      open: () => const BoogyiRoomsScreen(),
    ),
    _GameTile(
      title: 'ဘစ်ဂျူး',
      image: 'assets/games/big2.jpg',
      color: const Color(0xff0f766e),
      open: () => const Big2RoomsScreen(),
    ),
    _GameTile(
      title: 'ရာရှင်',
      image: 'assets/games/russian.jpg',
      color: const Color(0xffad5b16),
      open: () => const RussianRoomsScreen(),
    ),
    _GameTile(
      title: 'ပိုကာ',
      image: 'assets/games/rummy.jpg',
      color: const Color(0xff7842a1),
      open: () => const MyanmarRummyRoomsScreen(),
    ),
  ];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    GameRoomsShell.fullBleed.value = true;
    SystemChrome.setPreferredOrientations([
      DeviceOrientation.landscapeLeft,
      DeviceOrientation.landscapeRight,
    ]);
    _presence.start();
    _refreshWallet();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _presence.dispose();
    GameRoomsShell.fullBleed.value = false;
    SystemChrome.setPreferredOrientations([]);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      // Phone calls / app switchers can reset to portrait; re-lock landscape.
      GameRoomsShell.lockLandscape();
      _presence.start();
      _refreshWallet();
    } else if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached) {
      _presence.stop();
    }
  }

  Future<void> _refreshWallet() async {
    final request = ++_walletRequest;
    try {
      final wallet = await Api.instance.get('/game-wallet') as Map;
      if (mounted && request == _walletRequest)
        setState(() {
          _points = wallet['balance'] as num?;
          _walletError = false;
        });
    } catch (_) {
      if (mounted && request == _walletRequest)
        setState(() {
          _points = null;
          _walletError = true;
        });
    }
  }

  Future<void> _open(Widget screen) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    if (mounted) {
      SystemChrome.setPreferredOrientations([
        DeviceOrientation.landscapeLeft,
        DeviceOrientation.landscapeRight,
      ]);
      await _refreshWallet();
    }
  }

  bool _allowPop = false;
  bool _asking = false;

  Future<void> _requestExit() async {
    if (_allowPop || _asking) return;
    _asking = true;
    final ok = await GameRoomsShell.confirmLeave(
      context,
      message: 'Game Room မှ ထွက်မည်။',
    );
    _asking = false;
    if (!ok || !mounted) return;
    _performExit();
  }

  void _performExit() {
    if (widget.onExit != null) {
      // Admin embeds this screen: parent restores portrait / pops the host route.
      widget.onExit!();
      return;
    }
    setState(() => _allowPop = true);
    SystemChrome.setPreferredOrientations([]);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) Navigator.of(context).pop();
    });
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<Session>();
    final pointsLabel = _walletError
        ? 'Point —'
        : _points == null
        ? 'Point …'
        : '${session.money(_points)} point';

    final scaffold = Scaffold(
      backgroundColor: const Color(0xff0b1f17),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
          child: Column(
            children: [
              _TopBar(
                name: session.name,
                username: '${session.user?['username'] ?? ''}',
                pointsLabel: pointsLabel,
                showProfile: widget.showProfile,
                avatarAsset: PlayerAvatars.forUser(
                  session.user?['id'],
                  username: session.user?['username'],
                ),
                onExit: _requestExit,
                onWallet: () => _open(const GameWalletScreen()),
                onPlayers: () =>
                    _open(OnlinePlayersScreen(presence: _presence)),
                onProfile: () => _open(const ProfileScreen()),
              ),
              const SizedBox(height: 12),
              Expanded(
                child: LayoutBuilder(
                  builder: (context, constraints) {
                    // Five equal tiles in one landscape row; wrap only on very narrow width.
                    final count = _games.length;
                    final gap = 12.0;
                    final oneRow = constraints.maxWidth >= 560;
                    if (oneRow) {
                      return Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (var i = 0; i < count; i++) ...[
                            if (i > 0) SizedBox(width: gap),
                            Expanded(
                              child: _GameButton(
                                title: _games[i].title,
                                image: _games[i].image,
                                color: _games[i].color,
                                onTap: () => _open(_games[i].open()),
                              ),
                            ),
                          ],
                        ],
                      );
                    }
                    final cross = 2;
                    final tileW =
                        (constraints.maxWidth - gap * (cross - 1)) / cross;
                    final tileH = tileW / 1.05;
                    return GridView.count(
                      crossAxisCount: cross,
                      mainAxisSpacing: gap,
                      crossAxisSpacing: gap,
                      childAspectRatio: tileW / tileH,
                      children: [
                        for (final game in _games)
                          _GameButton(
                            title: game.title,
                            image: game.image,
                            color: game.color,
                            onTap: () => _open(game.open()),
                          ),
                      ],
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );

    // Admin host already owns system-back + confirm; avoid a second dialog.
    if (widget.onExit != null) return scaffold;

    return PopScope(
      canPop: _allowPop,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        await _requestExit();
      },
      child: scaffold,
    );
  }
}

class _TopBar extends StatelessWidget {
  const _TopBar({
    required this.name,
    required this.username,
    required this.pointsLabel,
    required this.showProfile,
    required this.avatarAsset,
    required this.onExit,
    required this.onWallet,
    required this.onPlayers,
    required this.onProfile,
  });

  final String name;
  final String username;
  final String pointsLabel;
  final bool showProfile;
  final String avatarAsset;
  final VoidCallback onExit;
  final VoidCallback onWallet;
  final VoidCallback onPlayers;
  final VoidCallback onProfile;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        const Text(
          'Game Room',
          style: TextStyle(
            color: Colors.white,
            fontWeight: FontWeight.w800,
            fontSize: 20,
          ),
        ),
        const Spacer(),
        _ChipButton(
          icon: Icons.people_outline,
          label: 'Online',
          onTap: onPlayers,
        ),
        const SizedBox(width: 8),
        _ChipButton(
          icon: Icons.account_balance_wallet_outlined,
          label: pointsLabel,
          onTap: onWallet,
        ),
        if (showProfile) ...[
          const SizedBox(width: 10),
          InkWell(
            onTap: onProfile,
            borderRadius: BorderRadius.circular(24),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                CircleAvatar(
                  radius: 20,
                  backgroundColor: const Color(0xff1f3d31),
                  backgroundImage: gameAssetImage(avatarAsset),
                ),
                const SizedBox(width: 8),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 110),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                        ),
                      ),
                      if (username.isNotEmpty)
                        Text(
                          '@$username',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: .7),
                            fontSize: 11,
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
        const SizedBox(width: 8),
        TextButton.icon(
          onPressed: onExit,
          icon: const Icon(Icons.logout, size: 18),
          label: const Text('ထွက်မယ်'),
          style: TextButton.styleFrom(foregroundColor: Colors.white),
        ),
      ],
    );
  }
}

class _ChipButton extends StatelessWidget {
  const _ChipButton({
    required this.icon,
    required this.label,
    required this.onTap,
  });
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white.withValues(alpha: .08),
      borderRadius: BorderRadius.circular(22),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(22),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 18, color: Colors.white),
              const SizedBox(width: 6),
              Text(
                label,
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w600,
                  fontSize: 12.5,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _GameButton extends StatelessWidget {
  const _GameButton({
    required this.title,
    required this.image,
    required this.color,
    required this.onTap,
  });

  final String title;
  final String image;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(18);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: radius,
        child: Ink(
          decoration: BoxDecoration(
            borderRadius: radius,
            border: Border.all(color: color.withValues(alpha: .55), width: 1.4),
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [color.withValues(alpha: .28), const Color(0xff10271d)],
            ),
            boxShadow: [
              BoxShadow(
                color: color.withValues(alpha: .22),
                blurRadius: 14,
                offset: const Offset(0, 6),
              ),
            ],
          ),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 10),
            child: Column(
              children: [
                Expanded(
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: gameAsset(
                      image,
                      fit: BoxFit.cover,
                      width: double.infinity,
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w800,
                    fontSize: 16,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
