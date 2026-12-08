import 'package:flutter/material.dart';
import 'game_wallet_screen.dart';
import 'online_players_screen.dart';
import 'big2_rooms_screen.dart';
import 'russian_rooms_screen.dart';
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
          subtitle: const Text('ဒိုင်နှင့် ထိုးသား — ဖဲ ၂/၃ ချပ် အပေါက်'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ShanRoomsScreen())),
        )),
        // The house's second game. It is switched on by the admin, and the screen says so itself
        // when it is off, rather than the button being hidden and the player left wondering.
        Card(child: ListTile(
          leading: const CircleAvatar(child: Icon(Icons.filter_2)),
          title: const Text('ဘစ်ဂျူး (Big 2)'),
          subtitle: const Text('ဒိုင်မရှိ — ဖဲ ၁၃ ချပ်စီ၊ အရင်ကုန်သူ နိုင်'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const Big2RoomsScreen())),
        )),
        // The house's third game. There are no turns in it at all: one deal, everybody arranges
        // thirteen cards at once, then every hand is turned face up (docs/russian-plan.md).
        Card(child: ListTile(
          leading: const CircleAvatar(child: Icon(Icons.filter_3)),
          title: const Text('ရာရှင် (၁၃ ချပ်)'),
          subtitle: const Text('ဖဲ ၁၃ ချပ်စီ — အပော် ၃ / အလယ် ၅ / အောက် ၅ ခွဲစီပြီ နှိုင်းယှဉ်'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RussianRoomsScreen())),
        )),
      ],
    ),
  );
}
