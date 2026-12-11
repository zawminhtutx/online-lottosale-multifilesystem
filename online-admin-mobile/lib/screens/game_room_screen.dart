import 'dart:math';

import 'package:flutter/material.dart';

import '../services/api.dart';
import 'game_rooms_screen.dart';
import 'shan_bot_settings_screen.dart';

// Running the game room: the switch that opens and shuts the game itself, what an hour of a
// player's own room costs, and the house wallet the game pays out of. The house's own rooms are a
// page under this one (game_rooms_screen.dart); the bot's own numbers and who may sell point
// cards are on ရှမ်းကိုးမီး Settings (shan_bot_settings_screen.dart). Admin only — the server
// refuses every other role.

class GameRoomScreen extends StatefulWidget {
  const GameRoomScreen({super.key});
  @override
  State<GameRoomScreen> createState() => _GameRoomScreenState();
}

class _GameRoomScreenState extends State<GameRoomScreen> {
  final walletAmount = TextEditingController();
  final walletNote = TextEditingController();
  final roomHourPrice = TextEditingController();
  final roomMaxHours = TextEditingController();
  final cashoutFee = TextEditingController();
  final betSeconds = TextEditingController();
  final turnSeconds = TextEditingController();
  final nextHandSeconds = TextEditingController();
  int houseBalance = 0;
  List<dynamic> houseTransactions = [];
  String? walletRequestId, walletRequestKey;
  bool loading = true, saving = false;
  bool gameEnabled = false;
  bool gameBusy = false; // a hand is still in play, so the game cannot be shut yet
  bool gameForcedOn = false; // the server environment forces it on
  String? error;

  @override
  void initState() { super.initState(); _load(); }

  @override
  void dispose() { walletAmount.dispose(); walletNote.dispose(); roomHourPrice.dispose(); roomMaxHours.dispose(); cashoutFee.dispose(); betSeconds.dispose(); turnSeconds.dispose(); nextHandSeconds.dispose(); super.dispose(); }

  Future<void> _load() async {
    try {
      final wallet = await Api.instance.get('/shan/house-wallet') as Map;
      final game = await Api.instance.get('/shan/game-mode') as Map;
      final rent = await Api.instance.get('/shan/room-settings') as Map;
      if (!mounted) return;
      setState(() {
        houseBalance = (wallet['balance'] as num).toInt();
        houseTransactions = wallet['transactions'] as List;
        gameEnabled = game['enabled'] == true;
        gameBusy = game['busy'] == true;
        gameForcedOn = game['forced_on'] == true;
        roomHourPrice.text = '${asInt(rent['hour_price'])}';
        roomMaxHours.text = '${asInt(rent['max_hours'])}';
        cashoutFee.text = '${asInt(rent['cashout_fee_percent'])}';
        betSeconds.text = '${asInt(rent['bet_seconds'])}';
        turnSeconds.text = '${asInt(rent['turn_seconds'])}';
        nextHandSeconds.text = '${asInt(rent['next_hand_seconds'])}';
        loading = false;
        error = null;
      });
    } catch (e) {
      if (mounted) setState(() { error = '$e'; loading = false; });
    }
  }

  // One switch for the game itself. Shutting it takes the game routes and the clock away, so the
  // server refuses while a hand is in play or a stake is still held; the message says which it was.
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
    final seconds = int.tryParse(betSeconds.text.trim());
    final turn = int.tryParse(turnSeconds.text.trim());
    final nextHand = int.tryParse(nextHandSeconds.text.trim());
    if (turn == null || turn < 5 || turn > 120) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('အလှည့် တစ်ခု အချိန်ကို ၅ မှ ၁၂၀ စက္ကန့် အတွင်း ထည့်ပါ')));
      return;
    }
    if (nextHand == null || nextHand < 1 || nextHand > 120) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('လက်နှစ်လက်အကြား အချိန်ကို ၁ မှ ၁၂၀ စက္ကန့် အတွင်း ထည့်ပါ')));
      return;
    }
    if (seconds == null || seconds < 5 || seconds > 180) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('လောင်းကြေး ထည့်ရမယ့် အချိန်ကို ၅ မှ ၁၈၀ စက္ကန့် အတွင်း ထည့်ပါ')));
      return;
    }
    if (price == null || price < 0 || hours == null || hours < 1 || hours > 24 || fee == null || fee < 0 || fee > 100) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('ဖွင့်ခ (၀ သို့မဟုတ် အထက်)၊ နာရီ (၁–၂၄) နှင့် ပြန်လဲခ (၀–၁၀၀%) ကို မှန်ကန်စွာ ထည့်ပါ')));
      return;
    }
    setState(() => saving = true);
    try {
      await Api.instance.put('/shan/room-settings', {'hour_price': price, 'max_hours': hours, 'cashout_fee_percent': fee,
        'bet_seconds': seconds, 'turn_seconds': turn, 'next_hand_seconds': nextHand});
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Room ဖွင့်ခ သိမ်းပြီးပါပြီ')));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('ရှမ်းကိုးမီး')),
    body: loading ? const Center(child: CircularProgressIndicator()) : error != null
      ? Center(child: TextButton(onPressed: _load, child: Text('$error — ပြန်စမ်းမည်')))
      : RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.settings),
            title: const Text('ရှမ်းကိုးမီး Settings'),
            subtitle: const Text('Bot နှင့် အလျော်အစား သတ်မှတ်ချက်များ'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ShanBotSettingsScreen())),
          ),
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
          const Divider(height: 28),
          // The house's own rooms moved to a page of their own (game_rooms_screen.dart): a card per
          // room reads better than a block here, and that page carries the buttons that open,
          // change and shut one. Same as the dashboard's Game Room → ကစားခန်းများ.
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.casino_outlined),
            title: const Text('အများသုံး ကစားခန်းများ', style: TextStyle(fontWeight: FontWeight.w700)),
            subtitle: const Text('ကစားသမားတိုင်း ဖိတ်စာ မလိုဘဲ ဝင်ကစားနိုင်သော ခန်းများကို ဖွင့်၊ ပြင်၊ ဖျက်'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const GameRoomsScreen())),
          ),
          const Divider(height: 28),
          Text('Room ဖွင့်ခ နှင့် လောင်းချိန်', style: Theme.of(context).textTheme.titleMedium),
          const Text('Room ဖွင့်သူ၏ ဂိမ်းပွိုင့်မှ ကြိုတင်ဖြတ်မည်။ နာရီပြည့်လျှင် ကစားနေသောလက် ပြီးဆုံးချိန်တွင် room အလိုအလျောက် ပိတ်မည်။ ဖွင့်ခ ၀ ဆိုလျှင် အခမဲ့ဖြစ်ပြီး အချိန်ကန့်သတ်ချက် မရှိပါ။'),
          TextField(controller: roomHourPrice, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: '၁ နာရီ ဖွင့်ခ (point)')),
          TextField(controller: roomMaxHours, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'အများဆုံး ဝယ်နိုင်သော နာရီ (၁–၂၄)')),
          TextField(controller: betSeconds, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'လောင်းကြေး ထည့်ရမယ့် အချိန် (စက္ကန့်)')),
          const Text('ဤအချိန်သည် အများဆုံး စောင့်ချိန်ဖြစ်သည် — ထိုးသားအားလုံး လောင်းကြေး ထည့်ပြီးပါက ၂ စက္ကန့်အတွင်း ဖဲဝေမည်။ ဤအချိန်အတွင်း မထည့်သူ့ကို အဲဒီလက် ချန်လွတ်မည်။ ကစားသမား တစ်ယောက်ထဲ ရှိပြီး မလောင်းဘဲ နေပါက ပွဲကို ရပ်ပြီး room ထဲက ထုတ်မည် — ပြန်ဝင်မှ ပြန်ကစားနိုင်မည်။'),
          TextField(controller: turnSeconds, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'အလှည့် တစ်ခု အချိန် (စက္ကန့်)')),
          const Text('ကစားသမား ဖဲဆွဲ/ရပ်၊ ဒိုင်အလှည့်၊ နှင့် ဒိုင်လုပ်မည့်သူ ထိုင်ရမယ့် အချိန်။ ကုန်လွန်ပါက ဒိုင်ဖဲကို bot အဆုံးတိုင် ကစားပေးမည်။'),
          TextField(controller: nextHandSeconds, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'လက်နှစ်လက်အကြား အချိန် (စက္ကန့်၊ ၁–၁၂၀)')),
          const Text('ဖဲသိမ်းပြီး ဤအချိန် အကြာမှာ နောက်လက် အလိုအလျောက် စမည်။ ၂ စက္ကန့် ဖြစ်သည်။'),
          TextField(controller: cashoutFee, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'ပွိုင့် → ငွေ ပြန်လဲခ (%)', suffixText: '%')),
          const Text('ပွိုင့် ၁ = ၁၀၀ ကျပ်။ ပြန်လဲသည့်အခါ ဤ % ကို ဖြတ်မည်ဖြစ်ကြောင်း player ကို ကစားခန်းတွင် ပြပြီးမှ အတည်ပြုခိုင်းသည်။'),
          const SizedBox(height: 8),
          FilledButton(onPressed: saving ? null : _saveRoomSettings, child: const Text('Room ဖွင့်ခ သိမ်းမည်')),
          const Divider(height: 28),
          Text('House wallet လက်ကျန်: $houseBalance point', style: Theme.of(context).textTheme.titleMedium),
          const Text('ဂိမ်းက အလျော်ပေးရန် ထုတ်သုံးသော ပွိုင့်အိတ်။'),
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
        ]),
      ),
  );
}
