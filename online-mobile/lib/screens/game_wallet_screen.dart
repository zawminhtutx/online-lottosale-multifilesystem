import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../services/api.dart';
import '../services/session.dart';
import 'qr_scan_screen.dart';

class GameWalletScreen extends StatefulWidget {
  const GameWalletScreen({super.key});
  @override
  State<GameWalletScreen> createState() => _GameWalletScreenState();
}

class _GameWalletScreenState extends State<GameWalletScreen> {
  final points = TextEditingController();
  final cardCode = TextEditingController();
  Map? wallet;
  bool busy = false;
  String? error, requestId;
  int? requestPoints;
  String? cardRequestId, cardRequestCode;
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
  void dispose() { points.dispose(); cardCode.dispose(); super.dispose(); }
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
  // Reads the card's QR — with the camera, or out of a picture of the card — and redeems it at
  // once, so a buyer never has to type the code unless they want to.
  Future<void> _scan() async {
    final code = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const QrScanScreen()));
    if (code == null || !mounted) return;
    cardCode.text = code;
    await _redeem();
  }

  // A game point card bought at the counter: the QR printed on it holds this code, so scanning it
  // with any QR app and pasting the code loads the points. The request id is kept per code, so a
  // tap that times out and is tried again credits the card once, never twice.
  Future<void> _redeem() async {
    final code = cardCode.text.trim().toUpperCase();
    if (code.length < 6) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('ကဒ်ပေါ်ပါ ကုဒ်ကို ထည့်ပါ (ဥပမာ GP-XXXX-XXXX-XXXX)')));
      return;
    }
    if (cardRequestCode != code) {
      final random = Random.secure();
      cardRequestId = 'card_${List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join()}';
      cardRequestCode = code;
    }
    setState(() => busy = true);
    try {
      final result = await Api.instance.post('/game-wallet/redeem', {'code': code, 'request_id': cardRequestId}) as Map;
      cardRequestId = null; cardRequestCode = null;
      if (!mounted) return;
      cardCode.clear();
      await context.read<Session>().refresh();
      await _load();
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('ကဒ်မှ ${result['points']} point ဖြည့်ပြီးပါပြီ')));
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
      const Text('2D/3D wallet ငွေ ၁၀၀ = ၁ game point။ ပွိုင့်ကို ငွေအဖြစ် ပြန်လဲလိုပါက ကစားခန်းအတွင်း ပြန်လဲနိုင်ပြီး ပြောင်းရွှေ့ခ ဖြတ်တောက်မည်။'),
      TextField(controller: points, keyboardType: TextInputType.number, inputFormatters: [FilteringTextInputFormatter.digitsOnly], onChanged: (_) => setState(() {}), decoration: const InputDecoration(labelText: 'ဝယ်မည့် point အရေအတွက်')),
      Builder(builder: (_) {
        final amount = int.tryParse(points.text);
        if (amount == null || amount <= 0 || amount > 90071992547409) return const SizedBox.shrink();
        return Padding(padding: const EdgeInsets.only(top: 8), child: Text('2D/3D wallet မှ ကုန်ကျငွေ: ${context.read<Session>().money(amount * 100)} ကျပ်'));
      }),
      const SizedBox(height: 12),
      FilledButton(onPressed: busy || wallet == null ? null : _buy, child: const Text('Game point ဝယ်မည်')),
      const SizedBox(height: 20),
      const Divider(),
      Text('ဂိမ်းပွိုင့် ကဒ်ဖြင့် ဖြည့်မည်', style: Theme.of(context).textTheme.titleMedium),
      const Text('ကဒ်ဝယ်ပြီးပါက ကဒ်ပေါ်ပါ QR ကို scan ဖတ်၍ ရသော ကုဒ် (သို့) ကဒ်ပေါ်ရေးထားသော ကုဒ်ကို ထည့်ပါ။'),
      TextField(controller: cardCode, textCapitalization: TextCapitalization.characters,
        decoration: const InputDecoration(labelText: 'ကဒ် ကုဒ်', hintText: 'GP-XXXX-XXXX-XXXX')),
      const SizedBox(height: 8),
      Row(children: [
        Expanded(child: OutlinedButton.icon(
          onPressed: busy || wallet == null ? null : _scan,
          icon: const Icon(Icons.qr_code_scanner),
          label: const Text('QR ဖတ်မည်'),
        )),
        const SizedBox(width: 8),
        Expanded(child: FilledButton(onPressed: busy || wallet == null ? null : _redeem, child: const Text('ပွိုင့်ဖြည့်မည်'))),
      ]),
      const Padding(padding: EdgeInsets.only(top: 6),
        child: Text('QR ဖတ်မည် — ကင်မရာဖြင့် (သို့) ဖုန်းထဲရှိ ကဒ်ပုံမှ ဖတ်နိုင်သည်', style: TextStyle(fontSize: 12))),
      const SizedBox(height: 16),
      for (final entry in (wallet?['transactions'] as List? ?? [])) ListTile(title: Text('${entry['type']}  ${entry['delta']} point'), subtitle: Text(_localTime(entry['created_at'])), trailing: Text('${entry['balance_after']}')),
    ]),
  );
}
