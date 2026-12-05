import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/session.dart';

class GameWalletScreen extends StatefulWidget {
  const GameWalletScreen({super.key});
  @override
  State<GameWalletScreen> createState() => _GameWalletScreenState();
}

class _GameWalletScreenState extends State<GameWalletScreen> {
  final points = TextEditingController();
  Map? wallet;
  bool busy = false;
  String? error, requestId;
  int? requestPoints;
  String _localTime(Object? value) {
    final raw = '$value';
    final parsed = DateTime.tryParse('${raw.replaceFirst(' ', 'T')}Z')?.toLocal();
    if (parsed == null) return raw;
    String two(int n) => n.toString().padLeft(2, '0');
    return '${parsed.year}-${two(parsed.month)}-${two(parsed.day)} ${two(parsed.hour)}:${two(parsed.minute)}:${two(parsed.second)}';
  }
  @override
  void initState() { super.initState(); _load(); }
  @override
  void dispose() { points.dispose(); super.dispose(); }
  Future<void> _load() async {
    try { final data = await Api.instance.get('/game-wallet') as Map; if (mounted) setState(() { wallet = data; error = null; }); }
    catch (e) { if (mounted) setState(() => error = '$e'); }
  }
  Future<void> _buy() async {
    final amount = int.tryParse(points.text.trim());
    if (amount == null || amount <= 0 || amount > 90071992547409) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('ဝယ်မည့် ပွိုင့်ကို ကိန်းပြည့်ထည့်ပါ'))); return;
    }
    if (requestPoints != amount) {
      final random = Random.secure();
      requestId = 'points_${List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join()}';
      requestPoints = amount;
    }
    setState(() => busy = true);
    try {
      await Api.instance.post('/game-wallet/purchase', {'points': amount, 'request_id': requestId});
      requestId = null; requestPoints = null;
      if (!mounted) return;
      points.clear();
      await context.read<Session>().refresh();
      await _load();
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Game point ဝယ်ပြီးပါပြီ')));
    } catch (e) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'))); }
    finally { if (mounted) setState(() => busy = false); }
  }
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Game point wallet')),
    body: ListView(padding: const EdgeInsets.all(20), children: [
      if (error != null) Text('Wallet ရယူ၍မရပါ: $error'),
      Text('Game point လက်ကျန်: ${wallet?['balance'] ?? '—'}', style: Theme.of(context).textTheme.titleLarge),
      const SizedBox(height: 12),
      const Text('2D/3D wallet ငွေ ၁၀၀ = ၁ game point။ ဝယ်ပြီးသော point ကို ငွေပြန်လဲ၍ မရပါ။'),
      TextField(controller: points, keyboardType: TextInputType.number, inputFormatters: [FilteringTextInputFormatter.digitsOnly], onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'ဝယ်မည့် point အရေအတွက်')),
      Builder(builder: (_) {
        final amount = int.tryParse(points.text);
        if (amount == null || amount <= 0 || amount > 90071992547409) return const SizedBox.shrink();
        return Padding(padding: const EdgeInsets.only(top: 8), child: Text('2D/3D wallet မှ ကုန်ကျငွေ: ${context.read<Session>().money(amount * 100)} ကျပ်'));
      }),
      const SizedBox(height: 12),
      FilledButton(onPressed: busy || wallet == null ? null : _buy, child: const Text('Game point ဝယ်မည်')),
      const SizedBox(height: 16),
      for (final entry in (wallet?['transactions'] as List? ?? [])) ListTile(title: Text('${entry['type']}  ${entry['delta']} point'), subtitle: Text(_localTime(entry['created_at'])), trailing: Text('${entry['balance_after']}')),
    ]),
  );
}
