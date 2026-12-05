import 'package:flutter/material.dart';
import 'dart:math';
import '../services/api.dart';

class ShanBotSettingsScreen extends StatefulWidget {
  const ShanBotSettingsScreen({super.key});
  @override
  State<ShanBotSettingsScreen> createState() => _ShanBotSettingsScreenState();
}

class _ShanBotSettingsScreenState extends State<ShanBotSettingsScreen> {
  final bankroll = TextEditingController();
  final playerFee = TextEditingController();
  final bankerFee = TextEditingController();
  final minimumBetPercent = TextEditingController();
  final walletAmount = TextEditingController();
  final walletNote = TextEditingController();
  final roomHourPrice = TextEditingController();
  final roomMaxHours = TextEditingController();
  final cashoutFee = TextEditingController();
  int houseBalance = 0;
  List<dynamic> houseTransactions = [];
  List<Map<String, dynamic>> masters = [];
  String? walletRequestId, walletRequestKey;
  int standAt = 5;
  int playerWinTarget = 50;
  Set<int> drawPoints = {0, 1, 2, 3, 4};
  String mode = 'auto';
  String bankerMode = 'rotation';
  bool catchEnabled = true, loading = true, saving = false;
  bool gameEnabled = false;
  bool gameBusy = false;   // a hand is still in play, so the game cannot be shut yet
  bool gameForcedOn = false; // the server environment forces it on

  String? error;

  @override
  void initState() { super.initState(); _load(); }
  @override
  void dispose() { bankroll.dispose(); playerFee.dispose(); bankerFee.dispose(); minimumBetPercent.dispose(); walletAmount.dispose(); walletNote.dispose(); roomHourPrice.dispose(); roomMaxHours.dispose(); cashoutFee.dispose(); super.dispose(); }

  Future<void> _load() async {
    try {
      final value = await Api.instance.get('/shan/settings') as Map;
      final wallet = await Api.instance.get('/shan/house-wallet') as Map;
      final game = await Api.instance.get('/shan/game-mode') as Map;
      // Who may print and sell game point cards: the admin hands the right to a master here.
      final rent = await Api.instance.get('/shan/room-settings') as Map;
      final accounts = (await Api.instance.get('/users?role=master') as List)
          .map((row) => Map<String, dynamic>.from(row as Map))
          .toList();
      if (!mounted) return;
      setState(() {
        bankroll.text = '${value['bankroll']}';
        playerFee.text = '${value['player_win_fee_percent'] ?? 5}';
        bankerFee.text = '${value['banker_profit_fee_percent'] ?? 5}';
        minimumBetPercent.text = '${value['minimum_bet_percent'] ?? 10}';
        houseBalance = (wallet['balance'] as num).toInt();
        houseTransactions = wallet['transactions'] as List;
        standAt = value['stand_at'] as int;
        mode = value['mode'] as String;
        bankerMode = value['banker_mode'] as String? ?? 'rotation';
        playerWinTarget = value['player_win_target'] as int? ?? 50;
        drawPoints = value['draw_points'] is List ? (value['draw_points'] as List).cast<int>().toSet() : {for (var i = 0; i < standAt && i < 8; i++) i};
        catchEnabled = value['catch_enabled'] == true;
        gameEnabled = game['enabled'] == true;
        gameBusy = game['busy'] == true;
        gameForcedOn = game['forced_on'] == true;
        masters = accounts;
        roomHourPrice.text = '${asInt(rent['hour_price'])}';
        roomMaxHours.text = '${asInt(rent['max_hours'])}';
        cashoutFee.text = '${asInt(rent['cashout_fee_percent'])}';
        loading = false;
        error = null;
      });
    } catch (e) {
      if (mounted) setState(() { error = '$e'; loading = false; });
    }
  }

  // One switch for the game itself. Shutting it takes the game routes and the clock away, so the
  // server refuses while a hand is in play; the message says which it was.
  Future<void> _setGameMode(bool on) async {
    setState(() => saving = true);
    try {
      await Api.instance.post('/shan/game-mode/${on ? 'enable' : 'disable'}', {});
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(on ? 'Game mode ဖွင့်ပြီးပါပြီ' : 'Game mode ပိတ်ပြီးပါပြီ')));
      await _load();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      await _load();
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  Future<void> _moveHouseFunds(String action) async {
    final amount = int.tryParse(walletAmount.text.trim());
    final note = walletNote.text.trim();
    if (amount == null || amount <= 0 || amount > 1000000000 || note.isEmpty || note.length > 255) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('ငွေပမာဏနှင့် မှတ်ချက်ကို မှန်ကန်စွာ ထည့်ပါ')));
      return;
    }
    final key = '$action:$amount:$note';
    if (walletRequestKey != key) {
      final random = Random.secure();
      walletRequestId = 'house_${List.generate(20, (_) => random.nextInt(16).toRadixString(16)).join()}';
      walletRequestKey = key;
    }
    setState(() => saving = true);
    try {
      await Api.instance.post('/shan/house-wallet/$action', {'amount': amount, 'note': note, 'request_id': walletRequestId});
      walletRequestId = null; walletRequestKey = null;
      if (!mounted) return;
      walletAmount.clear(); walletNote.clear();
      await _load();
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('House wallet စာရင်းသိမ်းပြီးပါပြီ')));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  // Room rent is charged to the player who opens a room, by the hour, and the room closes itself
  // when the time is up. The cash-out percentage is what the house keeps when points go back to money.
  Future<void> _saveRoomSettings() async {
    final price = int.tryParse(roomHourPrice.text.trim());
    final hours = int.tryParse(roomMaxHours.text.trim());
    final fee = int.tryParse(cashoutFee.text.trim());
    if (price == null || price < 0 || hours == null || hours < 1 || hours > 24 || fee == null || fee < 0 || fee > 100) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('ဖွင့်ခ (၀ သို့မဟုတ် အထက်)၊ နာရီ (၁–၂၄) နှင့် ပြန်လဲခ (၀–၁၀၀%) ကို မှန်ကန်စွာ ထည့်ပါ')));
      return;
    }
    setState(() => saving = true);
    try {
      await Api.instance.put('/shan/room-settings', {'hour_price': price, 'max_hours': hours, 'cashout_fee_percent': fee});
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Room ဖွင့်ခ သိမ်းပြီးပါပြီ')));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  // Cards a master already printed stay valid when the right is taken back; only new runs stop.
  Future<void> _setCardAccess(Map<String, dynamic> master, bool on) async {
    setState(() => saving = true);
    try {
      final saved = await Api.instance.patch('/users/${master['id']}', {'point_card_access': on}) as Map;
      if (!mounted) return;
      setState(() => master['point_card_access'] = saved['point_card_access']);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(on
            ? '${master['username']} ကို ဂိမ်းပွိုင့် ကဒ် ထုတ်ရောင်းခွင့် ပေးပြီး'
            : '${master['username']} ၏ ကဒ် ထုတ်ရောင်းခွင့် ပိတ်ပြီး')));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  Future<void> _save() async {
    final amount = int.tryParse(bankroll.text.trim());
    if (amount == null || amount < 50 || amount > 1000000000) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Bot မတည်ငွေ ၅၀ မှ ၁,၀၀၀,၀၀၀,၀၀၀ point အထိ သတ်မှတ်ပါ')));
      return;
    }
    final minimumRate = int.tryParse(minimumBetPercent.text.trim());
    if (minimumRate == null || minimumRate < 1 || minimumRate > 33 || ((amount * minimumRate + 99) ~/ 100) * 3 > amount) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('အနည်းဆုံးလောင်းကြေးကို ၁% မှ ၃၃% အတွင်း ရွေးပြီး အများဆုံးအလျော် ၃ ဆ ကာမိအောင် မတည်ငွေသတ်မှတ်ပါ')));
      return;
    }
    final playerRate = int.tryParse(playerFee.text.trim());
    final bankerRate = int.tryParse(bankerFee.text.trim());
    if (playerRate == null || bankerRate == null || playerRate < 0 || playerRate > 100 || bankerRate < 0 || bankerRate > 100) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('အကောက်နှုန်းကို ၀ မှ ၁၀၀ အထိ ကိန်းပြည့်ဖြင့် ထည့်ပါ')));
      return;
    }
    setState(() => saving = true);
    try {
      await Api.instance.put('/shan/settings', {'bankroll': amount, 'mode': mode, 'banker_mode': bankerMode, 'minimum_bet_percent': minimumRate, 'stand_at': standAt, 'catch_enabled': catchEnabled, 'player_win_fee_percent': playerRate, 'banker_profit_fee_percent': bankerRate, if (mode == 'target') 'player_win_target': playerWinTarget, if (mode == 'manual') 'draw_points': drawPoints.toList()..sort()});
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('သိမ်းဆည်းပြီးပါပြီ')));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('ရှမ်းကိုးမီး Settings')),
    body: loading ? const Center(child: CircularProgressIndicator()) : error != null
      ? Center(child: TextButton(onPressed: _load, child: Text('$error — ပြန်စမ်းမည်')))
      : ListView(padding: const EdgeInsets.all(16), children: [
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: gameEnabled,
          onChanged: saving || (gameEnabled && (gameBusy || gameForcedOn)) ? null : _setGameMode,
          title: Text(gameEnabled ? 'Game mode ဖွင့်ထားသည်' : 'Game mode ပိတ်ထားသည်', style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text(gameEnabled
            ? (gameForcedOn
                ? 'Server environment (SHAN_ONLINE_GAME=1) မှ ဖွင့်ထားသဖြင့် ဤနေရာမှ ပိတ်လို့မရပါ'
                : gameBusy
                  ? 'ကစားနေသောလက်များ ရှိနေသဖြင့် ယခု ပိတ်လို့မရပါ — ပြီးဆုံးမှ ပြန်စမ်းပါ'
                  : 'user၊ master နှင့် agent အားလုံး ကစားနိုင်သည်')
            : 'ကစားခန်းများ ဝင်လို့မရပါ'),
        ),
        const Text('Bot ကစားပုံနှင့် မတည်ငွေ settings များသည် local test mode တွင်သာ သက်ရောက်သည်။'),
        const Text('Auto တွင် ၅ ပေါက်မှ ရပ်ပြီး ဖမ်းခြင်းဖွင့်ထားသည်။ Manual တွင် ဒိုင်ဆွဲမည့် အပေါက်များကို ရွေးပါ။ ၈၊ ၉ ပေါက်နှင့် blackjack ၁၈၊ ၁၉ တွင် အလိုအလျောက်ရပ်မည်။ A+9 မှာ စည်းမျဉ်းအတိုင်း ဆက်ဆွဲမည်။'),
        const SizedBox(height: 16),
        Text('House wallet လက်ကျန်: $houseBalance point', style: Theme.of(context).textTheme.titleMedium),
        TextField(controller: walletAmount, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'ဖြည့် / ထုတ်မည့် point ပမာဏ')),
        TextField(controller: walletNote, maxLength: 255, decoration: const InputDecoration(labelText: 'ငွေစာရင်း မှတ်ချက်')),
        Wrap(spacing: 8, children: [
          FilledButton(onPressed: saving ? null : () => _moveHouseFunds('deposit'), child: const Text('House wallet point ဖြည့်')),
          OutlinedButton(onPressed: saving ? null : () => _moveHouseFunds('withdraw'), child: const Text('House wallet point ထုတ်')),
        ]),
        if (houseTransactions.isNotEmpty) ExpansionTile(title: const Text('House wallet စာရင်း'), children: [
          for (final entry in houseTransactions) ListTile(title: Text('${entry['type']}  ${entry['amount']} point'),
            subtitle: Text('${entry['created_at']} • ${entry['note'] ?? ''}'), trailing: Text('${entry['balance_after']}')),
        ]),
        const SizedBox(height: 16),
        Text('Room ဖွင့်ခ (နာရီအလိုက်)', style: Theme.of(context).textTheme.titleMedium),
        const Text('Room ဖွင့်သူ၏ ဂိမ်းပွိုင့်မှ ကြိုတင်ဖြတ်မည်။ နာရီပြည့်လျှင် ကစားနေသောလက် ပြီးဆုံးချိန်တွင် room အလိုအလျောက် ပိတ်မည်။ ဖွင့်ခ ၀ ဆိုလျှင် အခမဲ့ဖြစ်ပြီး အချိန်ကန့်သတ်ချက် မရှိပါ။'),
        TextField(controller: roomHourPrice, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: '၁ နာရီ ဖွင့်ခ (point)')),
        TextField(controller: roomMaxHours, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'အများဆုံး ဝယ်နိုင်သော နာရီ (၁–၂၄)')),
        TextField(controller: cashoutFee, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'ပွိုင့် → ငွေ ပြန်လဲခ (%)', suffixText: '%')),
        const Text('ပွိုင့် ၁ = ၁၀၀ ကျပ်။ ပြန်လဲသည့်အခါ ဤ % ကို ဖြတ်မည်ဖြစ်ကြောင်း player ကို ကစားခန်းတွင် ပြပြီးမှ အတည်ပြုခိုင်းသည်။'),
        FilledButton(onPressed: saving ? null : _saveRoomSettings, child: const Text('Room ဖွင့်ခ သိမ်းမည်')),
        const SizedBox(height: 16),
        Text('ဂိမ်းပွိုင့် ကဒ် ထုတ်ရောင်းခွင့်', style: Theme.of(context).textTheme.titleMedium),
        const Text('Admin သည် အမြဲ ထုတ်ရောင်းနိုင်သည်။ Master တစ်ဦးစီကို ဤနေရာမှ ခွင့်ပြု / ပိတ်နိုင်သည်။ ပိတ်လိုက်ပါက ကဒ်အသစ် ထုတ်မရတော့ဘဲ ထုတ်ပြီးကဒ်များကို ဝယ်သူများ ဆက်သုံးနိုင်သည်။'),
        if (masters.isEmpty) const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: Text('Master အကောင့် မရှိသေးပါ။')),
        for (final master in masters)
          SwitchListTile(
            value: asInt(master['point_card_access']) == 1,
            onChanged: saving ? null : (on) => _setCardAccess(master, on),
            title: Text('${master['username']}${master['name'] == null ? '' : ' · ${master['name']}'}'),
            subtitle: Text(asInt(master['point_card_access']) == 1 ? 'ကဒ် ထုတ်ရောင်းနိုင်သည်' : 'ကဒ် ထုတ်ရောင်းခွင့် မရှိ'),
          ),
        const SizedBox(height: 16),
        const Text('အကောက်နှုန်းများသည် ဒိုင်အလှည့်အသစ် စသည့်အခါ သက်ရောက်မည်။'),
        TextField(controller: playerFee, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Player အနိုင်ငွေ အကောက် (%)', suffixText: '%')),
        TextField(controller: bankerFee, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'ဒိုင်အလှည့်ပြီး အမြတ်အကောက် (%)', suffixText: '%')),
        const SizedBox(height: 16),
        DropdownButtonFormField<String>(initialValue: bankerMode, decoration: const InputDecoration(labelText: 'ဒိုင်စနစ်'), items: const [DropdownMenuItem(value: 'rotation', child: Text('အလှည့်ကျ ဒိုင်')), DropdownMenuItem(value: 'bot_only', child: Text('Bot တစ်ဦးတည်း ဒိုင်'))], onChanged: (value) { if (value != null) setState(() => bankerMode = value); }),
        const Text('စနစ်အသစ်သည် လက်ရှိဒိုင်အလှည့် ပြီးမှ စတင်သက်ရောက်မည်။'),
        TextField(controller: bankroll, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Bot ဒိုင် မတည်ငွေ')),
        TextField(controller: minimumBetPercent, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'မတည်ငွေအပေါ် အနည်းဆုံးလောင်းကြေး (%)', suffixText: '%')),
        const Text('ဥပမာ မတည်ငွေ ၅၀ point နှင့် ၁၀% ဆို အနည်းဆုံး ၅ point ဖြစ်သည်။ အပြောင်းအလဲသည် ဒိုင်အလှည့်အသစ်တွင် သက်ရောက်မည်။'),
        DropdownButtonFormField<String>(initialValue: mode, decoration: const InputDecoration(labelText: 'Mode'), items: const [DropdownMenuItem(value: 'auto', child: Text('Auto')), DropdownMenuItem(value: 'manual', child: Text('Manual')), DropdownMenuItem(value: 'target', child: Text('ရည်မှန်း နိုင်နှုန်း (စမ်းသပ်)'))], onChanged: (value) { if (value != null) setState(() => mode = value); }),
        if (mode == 'manual') ...[
          const Padding(padding: EdgeInsets.only(top: 16, bottom: 8), child: Text('ဒိုင်ဖဲဆွဲမည့် အပေါက်များ')),
          Wrap(spacing: 8, children: [for (var i = 0; i <= 7; i++) FilterChip(label: Text('$i ပေါက်'), selected: drawPoints.contains(i), onSelected: (selected) => setState(() { if (selected) { drawPoints.add(i); } else { drawPoints.remove(i); } }))]),
          const Text('မရွေးထားသော အပေါက်တွင် ဒိုင်ရပ်မည်။ ၃ ပေါက် ဖမ်းခြင်းကို အောက်တွင် သီးခြားသတ်မှတ်နိုင်သည်။'),
        ],
        if (mode == 'target') ...[
          DropdownButtonFormField<int>(initialValue: playerWinTarget, decoration: const InputDecoration(labelText: 'Player နိုင်နှုန်း ရည်မှန်းချက်'), items: [for (var i = 40; i <= 60; i++) DropdownMenuItem(value: i, child: Text('$i%'))], onChanged: (value) { if (value != null) setState(() => playerWinTarget = value); }),
          const Text('Bot ဒိုင်အတွက် စမ်းသပ်ရည်မှန်းချက်သာ ဖြစ်ပြီး နိုင်နှုန်းအတိအကျ အာမမခံပါ။ ဖဲအစဉ်မပြောင်းဘဲ bot ၏ ဆွဲ/ရပ်ပုံသာ ပြောင်းသည်။ ၅၀% အောက် ရည်မှန်းချက်များသည် တူညီသော အားကောင်းသည့် bot ပုံစံကို သုံးပြီး ၄၀% ရရှိမည်ဟု မဆိုလိုပါ။ Player ကစားပုံ၊ ဖမ်းခြင်းနှင့် အရေအတွက်ကြောင့် ရလဒ်ကွာနိုင်သည်။'),
        ],
        if (mode != 'auto') SwitchListTile(title: const Text('ဖမ်းခြင်း ဖွင့်မည်'), value: catchEnabled, onChanged: (value) => setState(() => catchEnabled = value)),
        const SizedBox(height: 16),
        FilledButton(onPressed: saving ? null : _save, child: const Text('သိမ်းမည်')),
      ]),
  );
}
