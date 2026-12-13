import 'package:flutter/material.dart';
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
  final pairTimes = TextEditingController();
  final threeSuitTimes = TextEditingController();
  final tripsTimes = TextEditingController();
  List<Map<String, dynamic>> masters = [];
  int standAt = 5;
  int playerWinTarget = 50;
  Set<int> drawPoints = {0, 1, 2, 3, 4};
  String mode = 'auto';
  bool catchEnabled = true, loading = true, saving = false;

  String? error;

  @override
  void initState() { super.initState(); _load(); }
  @override
  void dispose() {
    bankroll.dispose(); playerFee.dispose(); bankerFee.dispose(); minimumBetPercent.dispose();
    pairTimes.dispose(); threeSuitTimes.dispose(); tripsTimes.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final value = await Api.instance.get('/shan/settings') as Map;
      // Who may print and sell game point cards: the admin hands the right to a master here.
      final accounts = (await Api.instance.get('/users?role=master') as List)
          .map((row) => Map<String, dynamic>.from(row as Map))
          .toList();
      if (!mounted) return;
      setState(() {
        bankroll.text = '${value['bankroll']}';
        playerFee.text = '${value['player_win_fee_percent'] ?? 5}';
        bankerFee.text = '${value['banker_profit_fee_percent'] ?? 5}';
        minimumBetPercent.text = '${value['minimum_bet_percent'] ?? 10}';
        pairTimes.text = '${value['pair_times'] ?? 2}';
        threeSuitTimes.text = '${value['three_suit_times'] ?? 3}';
        tripsTimes.text = '${value['trips_times'] ?? 5}';
        standAt = value['stand_at'] as int;
        mode = value['mode'] as String;
        playerWinTarget = value['player_win_target'] as int? ?? 50;
        drawPoints = value['draw_points'] is List ? (value['draw_points'] as List).cast<int>().toSet() : {for (var i = 0; i < standAt && i < 8; i++) i};
        catchEnabled = value['catch_enabled'] == true;
        masters = accounts;
        loading = false;
        error = null;
      });
    } catch (e) {
      if (mounted) setState(() { error = '$e'; loading = false; });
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
    final pair = int.tryParse(pairTimes.text.trim());
    final threeSuit = int.tryParse(threeSuitTimes.text.trim());
    final trips = int.tryParse(tripsTimes.text.trim());
    final maxMult = [pair ?? 2, threeSuit ?? 3, trips ?? 5].reduce((a, b) => a > b ? a : b);
    if (minimumRate == null || minimumRate < 1 || minimumRate > 33
        || ((amount * minimumRate + 99) ~/ 100) * maxMult > amount) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text('အနည်းဆုံးလောင်းကြေးကို ၁% မှ ၃၃% အတွင်း ရွေးပြီး အများဆုံးအလျော် $maxMult ဆ ကာမိအောင် မတည်ငွေသတ်မှတ်ပါ')));
      return;
    }
    if (pair == null || threeSuit == null || trips == null
        || pair < 1 || pair > 20 || threeSuit < 1 || threeSuit > 20 || trips < 1 || trips > 20) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('လျော်ငွေအဆကို ၁ မှ ၂၀ အထိ ကိန်းပြည့်ဖြင့် ထည့်ပါ')));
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
      await Api.instance.put('/shan/settings', {
        'bankroll': amount,
        'mode': mode,
        'minimum_bet_percent': minimumRate,
        'stand_at': standAt,
        'catch_enabled': catchEnabled,
        'player_win_fee_percent': playerRate,
        'banker_profit_fee_percent': bankerRate,
        'pair_times': pair,
        'three_suit_times': threeSuit,
        'trips_times': trips,
        if (mode == 'target') 'player_win_target': playerWinTarget,
        if (mode == 'manual') 'draw_points': drawPoints.toList()..sort(),
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('သိမ်းဆည်းပြီး — ဒိုင်အလှည့်အသစ်မှ အသက်ဝင်မည်'),
        ));
      }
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
        const Text('ဂိမ်း ဖွင့်/ပိတ်၊ Room ဖွင့်ခ နှင့် House wallet ကို Game Room စာမျက်နှာတွင် ထားရှိသည်။', style: TextStyle(color: Colors.black54)),
        const SizedBox(height: 10),
        const Text('Bot ကစားပုံနှင့် မတည်ငွေ settings များသည် local test mode တွင်သာ သက်ရောက်သည်။'),
        const Text('Auto တွင် ၅ ပေါက်မှ ရပ်ပြီး ဖမ်းခြင်းဖွင့်ထားသည်။ Manual တွင် ဒိုင်ဆွဲမည့် အပေါက်များကို ရွေးပါ။ ၈၊ ၉ ပေါက်နှင့် blackjack ၁၈၊ ၁၉ တွင် အလိုအလျောက်ရပ်မည်။ A+9 မှာ စည်းမျဉ်းအတိုင်း ဆက်ဆွဲမည်။'),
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
        const Text('အကောက်နှုန်းနှင့် လျော်ငွေအဆများသည် ဒိုင်အလှည့်အသစ် စသည့်အခါ သက်ရောက်မည်။'),
        TextField(controller: playerFee, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Player အနိုင်ငွေ အကောက် (%)', suffixText: '%')),
        TextField(controller: bankerFee, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'ဒိုင်အလှည့်ပြီး အမြတ်အကောက် (%)', suffixText: '%')),
        const SizedBox(height: 16),
        Text('လျော်ငွေ အဆ', style: Theme.of(context).textTheme.titleMedium),
        TextField(controller: pairTimes, keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'အရောင်တူ ၂ / ကပ် အဆ', helperText: 'ပုံမှန် ၂ ဆ')),
        TextField(controller: threeSuitTimes, keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'အရောင်တူ သုံးချပ် အဆ', helperText: 'ပုံမှန် ၃ ဆ')),
        TextField(controller: tripsTimes, keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: '၃လုံးတူ အဆ', helperText: 'ပုံမှန် ၅ ဆ')),
        const SizedBox(height: 16),
        // ဒိုင်စနစ် is each room's own setting now, picked when the admin opens a public room
        // (Game Room → ကစားခန်းများ), so it is no longer one switch for the whole system.
        const Text('ဒိုင်စနစ် (အလှည့်ကျ / Bot တစ်ဦးတည်း) ကို ကစားခန်းတစ်ခုစီအတွက် Game Room → ကစားခန်းများ တွင် ရွေးရသည်။',
          style: TextStyle(color: Colors.black54)),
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
        SwitchListTile(
          title: const Text('ဖမ်းခြင်း ဖွင့်မည်'),
          subtitle: mode == 'auto'
              ? const Text('Auto mode တွင် ပုံမှန် ဖမ်းခြင်း စည်းမျဉ်း သုံးသည်')
              : null,
          value: catchEnabled,
          onChanged: (value) => setState(() => catchEnabled = value),
        ),
        const SizedBox(height: 16),
        FilledButton(onPressed: saving ? null : _save, child: const Text('သိမ်းမည်')),
      ]),
  );
}
