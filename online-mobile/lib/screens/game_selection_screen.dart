import 'package:flutter/material.dart';
import 'game_wallet_screen.dart';
import 'online_players_screen.dart';
import 'shan_rooms_screen.dart';

class GameSelectionScreen extends StatelessWidget {
  const GameSelectionScreen({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Game Room')),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(child: ListTile(
          leading: const CircleAvatar(child: Icon(Icons.account_balance_wallet)),
          title: const Text('Game point wallet'),
          subtitle: const Text('ငွေ ၁၀၀ = ၁ point'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const GameWalletScreen())),
        )),
        Card(child: ListTile(
          leading: const CircleAvatar(child: Icon(Icons.people)),
          title: const Text('Online ကစားသမားများ'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OnlinePlayersScreen())),
        )),
        const SizedBox(height: 16),
        Text('Game ရွေးချယ်ပါ', style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 12),
        Card(child: ListTile(
          leading: const CircleAvatar(child: Icon(Icons.style)),
          title: const Text('ရှမ်းကိုးမီး'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ShanRoomsScreen())),
        )),
      ],
    ),
  );
}
