import 'package:flutter/material.dart';

import 'russian_rules.dart';

/// Read-before-entry page for public card rooms. Returning true is the user's consent to enter.
class RoomRulesGate extends StatelessWidget {
  const RoomRulesGate({super.key, required this.game});

  final String game;

  @override
  Widget build(BuildContext context) {
    final russian = game == 'ရာရှင်';
    final boogyi = game == 'ဘူကြီး';
    return Scaffold(
      appBar: AppBar(title: Text('$game ကစားနည်း')),
      body: SafeArea(child: Column(children: [
        Expanded(child: SingleChildScrollView(padding: const EdgeInsets.all(20), child: Card(
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: russian
                ? const RussianRules()
                : boogyi
                    ? const _BoogyiRules()
                    : const _Big2Rules(),
          ),
        ))),
        Padding(padding: const EdgeInsets.fromLTRB(20, 8, 20, 18), child: Row(children: [
          Expanded(child: OutlinedButton(onPressed: () => Navigator.pop(context, false), child: const Text('ပြန်ထွက်မည်'))),
          const SizedBox(width: 12),
          Expanded(child: FilledButton.icon(
            onPressed: () => Navigator.pop(context, true),
            icon: const Icon(Icons.check_circle_outline), label: const Text('ဖတ်ပြီးပါပြီ၊ ဝင်မည်'),
          )),
        ])),
      ])),
    );
  }
}

class _Big2Rules extends StatelessWidget {
  const _Big2Rules();
  @override
  Widget build(BuildContext context) => const Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    Text('ဘစ်ဂျူး (Big 2) ကစားနည်းနှင့် စည်းကမ်း', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
    SizedBox(height: 14),
    Text('ကစားသူတိုင်း ဖဲ ၁၃ ချပ်စီရမည်။ ကိုယ့်အလှည့်တွင် စားပွဲပေါ်က အတွဲကို အနိုင်ယူနိုင်သော ဖဲတစ်ချပ်၊ တစ်စုံ၊ သုံးချပ်၊ သို့မဟုတ် ငါးချပ်အတွဲကို ချပါ။ မချလိုလျှင် Pass ကိုနှိပ်ပါ။', style: TextStyle(height: 1.5)),
    SizedBox(height: 12),
    Text('ဖဲအမျိုးအစားအဆင့် — တစ်ချပ် < တစ်စုံ < သုံးချပ် < ငါးချပ်။ ငါးချပ်အတွဲတွင် Straight < Flush < Full House < Four of a Kind + တစ်ချပ် < Straight Flush ဖြစ်သည်။ အမျိုးအစားနှင့် ဖဲတန်ဖိုးတူလျှင် သတ်မှတ်ထားသော အမြင့်ဖဲ/အပွင့်ဖြင့် နှိုင်းယှဉ်မည်။', style: TextStyle(height: 1.5)),
    SizedBox(height: 12),
    Text('ဖဲအားလုံးကို အရင်ဆုံးချပြီးသူ ပွဲနိုင်သည်။ ပွဲဝင်ကြေးနှင့် ဖဲတစ်ချပ်နှုန်းကို room ဖွင့်စဉ်ပြထားသည့်အတိုင်းတွက်မည်။', style: TextStyle(height: 1.5)),
  ]);
}

class _BoogyiRules extends StatelessWidget {
  const _BoogyiRules();
  @override
  Widget build(BuildContext context) => const Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    Text('ဘူကြီး ကစားနည်းနှင့် စည်းကမ်း', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
    SizedBox(height: 14),
    Text('ကစားသမား ၂–၆ ဦး။ တစ်ဦးကို ဖဲ ၅ ချပ် (အပေါ် ၂ + အောက် ၃)။ A=1၊ 10/J/Q/K=0။ အောက် ၃ချပ် ပေါင်း ဆယ်ပြည့်မှ ဖြစ်ဖဲ၊ မပြည့်ရင် ပျက်ဖဲ။', style: TextStyle(height: 1.5)),
    SizedBox(height: 12),
    Text('အပေါ် ၂ချပ် ပေါက် = ပေါင်း၏ ဂဏန်း (၉ အကောင်းဆုံး)။ ပေါက်တူရင် အမြင့်ဖဲဖြင့် နှိုင်း။ အပွင့်တူ သို့မဟုတ် ကပ်ဖြစ်ရင် ရှုံးသူ နှစ်ဆပေးရမည်။', style: TextStyle(height: 1.5)),
    SizedBox(height: 12),
    Text('ဒိုင်နှင့်သာ ယှဉ်ရှင်းသည်။ လူတစ်ဦးထဲဆို bot ဝင်ကစားပြီး bot က ဒိုင်လုပ်သည်။', style: TextStyle(height: 1.5)),
  ]);
}
