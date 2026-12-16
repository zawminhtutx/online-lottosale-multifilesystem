import 'dart:async';

import 'package:flutter/material.dart';

import '../services/api.dart';
import '../services/presence.dart';
import 'game_assets.dart';
import 'game_rooms_shell.dart';
import 'player_avatars.dart';

class OnlinePlayersScreen extends StatefulWidget {
  const OnlinePlayersScreen({super.key, required this.presence});
  final Presence presence;

  @override
  State<OnlinePlayersScreen> createState() => _OnlinePlayersScreenState();
}

class _OnlinePlayersScreenState extends State<OnlinePlayersScreen> {
  late Future<List<Map<String, dynamic>>> _players;
  StreamSubscription<String>? _subscription;

  @override
  void initState() {
    super.initState();
    _players = _load();
    _subscription = widget.presence.events.listen((event) {
      if (event == 'game_room_presence' && mounted) _refresh();
    });
  }

  @override
  void dispose() {
    _subscription?.cancel();
    super.dispose();
  }

  Future<List<Map<String, dynamic>>> _load() async {
    final result = await Api.instance.get('/shan/online');
    return (result as List)
        .map((row) => Map<String, dynamic>.from(row as Map))
        .toList();
  }

  Future<void> _refresh() async {
    final pending = _load();
    setState(() => _players = pending);
    try {
      await pending;
    } catch (_) {
      // FutureBuilder displays the error and lets the user retry.
    }
  }

  @override
  Widget build(BuildContext context) {
    return GameRoomsShell(
      title: 'Online ကစားသူများ',
      portrait: false,
      leaveMessage: 'Online စာရင်းမှ ထွက်မည်။',
      actions: [
        IconButton(
          onPressed: _refresh,
          icon: const Icon(Icons.refresh),
          color: Colors.white,
          tooltip: 'ပြန်စစ်မည်',
        ),
      ],
      body: FutureBuilder<List<Map<String, dynamic>>>(
        future: _players,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const Center(
              child: CircularProgressIndicator(color: Colors.white),
            );
          }
          if (snapshot.hasError) {
            return Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Text(
                    'Online စာရင်း ရယူ၍မရပါ',
                    style: TextStyle(color: Colors.white70),
                  ),
                  TextButton(
                    onPressed: _refresh,
                    child: const Text('ပြန်ကြိုးစားမည်'),
                  ),
                ],
              ),
            );
          }
          final players = snapshot.data ?? [];
          if (players.isEmpty) {
            return const Center(
              child: Text(
                'အခြား online ကစားသူ မရှိသေးပါ',
                style: TextStyle(color: Colors.white70),
              ),
            );
          }
          return RefreshIndicator(
            color: Colors.white,
            backgroundColor: const Color(0xff176b46),
            onRefresh: _refresh,
            child: GridView.builder(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 24),
              gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                maxCrossAxisExtent: 280,
                mainAxisExtent: 88,
                mainAxisSpacing: 10,
                crossAxisSpacing: 10,
              ),
              itemCount: players.length,
              itemBuilder: (context, index) {
                final player = players[index];
                final username = '${player['username'] ?? ''}';
                final display =
                    '${player['name_mm'] ?? player['name'] ?? username}';
                final avatar = PlayerAvatars.forUser(
                  player['id'],
                  username: username,
                );
                return Material(
                  color: const Color(0xff143326),
                  borderRadius: BorderRadius.circular(16),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(16),
                    onTap: null,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      child: Row(
                        children: [
                          CircleAvatar(
                            radius: 28,
                            backgroundColor: const Color(0xff1f3d31),
                            backgroundImage: gameAssetImage(avatar),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Text(
                                  display,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontWeight: FontWeight.w800,
                                    fontSize: 14,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '@$username',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    color: Colors.white.withValues(alpha: .72),
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const Icon(
                            Icons.circle,
                            color: Color(0xff34d399),
                            size: 12,
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              },
            ),
          );
        },
      ),
    );
  }
}
