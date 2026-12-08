import 'package:flutter/material.dart';
import 'dart:async';

import '../services/api.dart';
import '../services/presence.dart';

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
  void dispose() { _subscription?.cancel(); super.dispose(); }

  Future<List<Map<String, dynamic>>> _load() async {
    final result = await Api.instance.get('/shan/online');
    return (result as List).map((row) => Map<String, dynamic>.from(row as Map)).toList();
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
    return Scaffold(
      appBar: AppBar(title: const Text('Online ကစားသူများ'), actions: [
        IconButton(onPressed: _refresh, icon: const Icon(Icons.refresh), tooltip: 'ပြန်စစ်မည်'),
      ]),
      body: FutureBuilder<List<Map<String, dynamic>>>(
        future: _players,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snapshot.hasError) {
            return Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
              const Text('Online စာရင်း ရယူ၍မရပါ'),
              TextButton(onPressed: _refresh, child: const Text('ပြန်ကြိုးစားမည်')),
            ]));
          }
          final players = snapshot.data ?? [];
          if (players.isEmpty) return const Center(child: Text('အခြား online ကစားသူ မရှိသေးပါ'));
          return RefreshIndicator(
            onRefresh: _refresh,
            child: ListView.builder(
              itemCount: players.length,
              itemBuilder: (context, index) {
                final player = players[index];
                final name = '${player['name_mm'] ?? player['name'] ?? player['username']}';
                return ListTile(
                  leading: const CircleAvatar(child: Icon(Icons.person)),
                  title: Text(name),
                  subtitle: Text('@${player['username']}'),
                  trailing: const Icon(Icons.circle, color: Colors.green, size: 12),
                );
              },
            ),
          );
        },
      ),
    );
  }
}
