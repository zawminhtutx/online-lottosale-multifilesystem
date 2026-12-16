import 'package:flutter/material.dart';

/// Player-facing rules shared by the lobby and the table's information drawer.
class RussianRules extends StatelessWidget {
  const RussianRules({super.key, this.suitTiebreak, this.wheel});

  // Null means the game has not been dealt yet; the server fixes the rule at the deal.
  final bool? suitTiebreak;
  final String? wheel;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(
        'ရာရှင် ကစားနည်းနှင့် အနိုင်အရှုံး',
        style: Theme.of(context).textTheme.titleMedium,
      ),
      const SizedBox(height: 8),
      const Text(
        'ဖဲ ၁၃ ချပ်ကို အပေါ် ၃ ချပ်၊ အလယ် ၅ ချပ်၊ အောက် ၅ ချပ် စီပါ။ '
        'အပေါ် ≤ အလယ် ≤ အောက် ဖြစ်ရမည်။ အစီမမှန်ပါက ဖဲပျက်သည်။\n\n'
        'ဖဲအဆင့်ကြီးစဉ် — စထရိတ်ဖလပ် > လေးချပ် > ဖူးဟောက် > ဖလပ် > '
        'စထရိတ် > သုံးချပ် > ကပ်နှစ်ထပ် > ကပ် > အမြင့်ဖဲ။ '
        'အပေါ် ၃ ချပ်တွင် သုံးချပ်၊ ကပ်၊ အမြင့်ဖဲသာ ရှိသည်။\n\n'
        'ပြိုင်ဘက်နှင့် အပေါ်ချင်း၊ အလယ်ချင်း၊ အောက်ချင်း ယှဉ်ပြီး တန်းတစ်တန်းစီ၏ '
        'နိုင်သူက ထိုတန်းအတွက် သတ်မှတ်ထားသော point ရမည်။ အဆင့်တူလျှင် ဖဲတန်ဖိုးများကို နှိုင်းယှဉ်မည်။',
        style: TextStyle(height: 1.4),
      ),
      const SizedBox(height: 8),
      Text(
        suitTiebreak == false
            ? 'ယခုပွဲသည် စည်းမျဉ်းအဟောင်းဖြင့် စထားသောကြောင့် ဖဲတန်ဖိုးတူလျှင် ထိုတန်း သရေဖြစ်သည်။'
            : 'ဖဲတန်ဖိုးအားလုံးတူလျှင် အမြင့်ဆုံးဖဲ၏ အပွင့်ကြီးသူနိုင်သည်။ အပွင့်အစဉ် — '
                  'စပိတ် ♠ > ဟက် ♥ > ညှင်း ♣ > ဒေါင့် ♦။ ဥပမာ K-9-7 တူလျှင် K♠ ပါသူနိုင်သည်။ '
                  '2-3-4-5-6 တူလျှင် 6♠ ပါသူနိုင်သည်။${suitTiebreak == null ? ' ဤစည်းမျဉ်းသည် ပွဲအသစ်များတွင် သက်ရောက်သည်။' : ''}',
        style: const TextStyle(height: 1.4),
      ),
      const SizedBox(height: 8),
      Text(
        wheel == 'low'
            ? 'A-2-3-4-5 သည် အနိမ့်ဆုံး စထရိတ်ဖြစ်ပြီး ၅ ၏ အပွင့်ကို ယှဉ်သည်။'
            : wheel == 'second_highest'
            ? 'A-2-3-4-5 သည် ဒုတိယအမြင့်ဆုံး စထရိတ်ဖြစ်သည်။'
            : 'A-2-3-4-5 ၏ စထရိတ်အဆင့်ကို ဂိမ်း setting အလိုက် သတ်မှတ်သည်။',
        style: const TextStyle(height: 1.4),
      ),
      const SizedBox(height: 8),
      const Text(
        'ထိပ်သုံး၊ လေးချပ်၊ စထရိတ်ဖလပ်ဖြင့် နိုင်လျှင် နိုင်သူ၏ဖဲအတွက် သတ်မှတ်ထားသော အဆဖြင့် တွက်သည်။ '
        'ဖဲပျက်သူသည် ဖဲမပျက်သော ပြိုင်ဘက်ကို သုံးတန်းလုံး ရှုံးသည်။ နှစ်ဦးလုံး ဖဲပျက်လျှင် အချင်းချင်း မရှင်းပါ။\n\n'
        'ကစားသူအားလုံး အချင်းချင်း ပတ်လည်ယှဉ်ကစားသည်။ '
        'အနိုင်အရှုံးအားလုံးကို ပေါင်းပြီးမှ အသားတင်နိုင်ငွေမှ သတ်မှတ်ထားသော အကောက်ကို ဖြတ်သည် '
        '(house ledger ဖွင့်ထားချိန်တွင်သာ)။ အရှုံး သို့မဟုတ် သရေတွင် အကောက်မဖြတ်ပါ။',
        style: TextStyle(height: 1.4),
      ),
    ],
  );
}
