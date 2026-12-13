import { api } from '/common/js/api.js';
import { h, mount, pageHeader, toast } from '/common/js/ui.js';
import { shanStyles, shanNumber as number, shanField as field } from '../shan-styles.js';

// The bot's own numbers and who may sell point cards. Opening the game, room rent and the house
// wallet are the Game Room page's (pages/game-room.js).
export default async function shanSettings(main) {
  mount(main, pageHeader('ရှမ်းကိုးမီး Settings'), h('p', {}, 'Loading…'));
  let settings, masters;
  try { [settings, masters] = await Promise.all([api.get('/shan/settings'), api.get('/users?role=master')]); }
  catch (e) { mount(main, pageHeader('ရှမ်းကိုးမီး Settings'), h('p', {}, `ဖွင့်မရပါ: ${e.message}`), h('button', { onclick: () => shanSettings(main) }, 'ပြန်စမ်းမည်')); return; }
  const choose = (value, options) => h('select', { value }, options.map(([v, label]) => h('option', { value: v }, label)));
  const bankroll = number(settings.bankroll, 50, 1000000000);
  const minimum = number(settings.minimum_bet_percent, 1, 33);
  const playerFee = number(settings.player_win_fee_percent, 0, 100);
  const bankerFee = number(settings.banker_profit_fee_percent, 0, 100);
  const pairTimes = number(settings.pair_times ?? 2, 1, 20);
  const threeSuitTimes = number(settings.three_suit_times ?? 3, 1, 20);
  const tripsTimes = number(settings.trips_times ?? 5, 1, 20);
  const mode = choose(settings.mode, [['auto', 'Auto'], ['manual', 'Manual'], ['target', 'ရည်မှန်းနိုင်နှုန်း (စမ်းသပ်)']]);
  const target = number(settings.player_win_target ?? 50, 40, 60);
  const catchEnabled = h('input', { type: 'checkbox', checked: settings.catch_enabled });
  const selected = settings.draw_points ?? Array.from({ length: Math.min(settings.stand_at, 8) }, (_, i) => i);
  const draws = Array.from({ length: 8 }, (_, i) => h('input', { type: 'checkbox', checked: selected.includes(i) }));
  const manualRow = h('div', {}, h('p', {}, 'ဒိုင်ဖဲဆွဲမည့် အပေါက်များ'), h('div', { class: 'shan-draws' }, draws.map((input, i) => h('label', {}, input, ` ${i} ပေါက်`))));
  const targetRow = field('Player နိုင်နှုန်း ရည်မှန်းချက် (%)', target);
  const updateMode = () => { manualRow.hidden = mode.value !== 'manual'; targetRow.hidden = mode.value !== 'target'; };
  mode.addEventListener('change', updateMode); updateMode();
  const form = h('form', { class: 'shan-card', onsubmit: async (event) => {
    event.preventDefault();
    const payload = {
      bankroll: Number(bankroll.value),
      minimum_bet_percent: Number(minimum.value),
      player_win_fee_percent: Number(playerFee.value),
      banker_profit_fee_percent: Number(bankerFee.value),
      pair_times: Number(pairTimes.value),
      three_suit_times: Number(threeSuitTimes.value),
      trips_times: Number(tripsTimes.value),
      mode: mode.value,
      stand_at: settings.stand_at,
      catch_enabled: catchEnabled.checked,
    };
    if (mode.value === 'manual') payload.draw_points = draws.flatMap((input, i) => input.checked ? [i] : []);
    if (mode.value === 'target') payload.player_win_target = Number(target.value);
    const button = form.querySelector('button[type="submit"]'); button.disabled = true;
    try { settings = await api.put('/shan/settings', payload); toast('Settings သိမ်းပြီး — ဒိုင်အလှည့်အသစ်မှ အသက်ဝင်မည်', 'good'); }
    catch (e) { toast(`မသိမ်းနိုင်ပါ: ${e.message}`, 'bad'); }
    finally { button.disabled = false; }
  } }, h('h2', {}, 'Game settings'),
    h('p', {}, 'အကောက်နှုန်း၊ လျော်ငွေအဆ၊ ဒိုင်စနစ်နှင့် အနည်းဆုံးလောင်းကြေး ပြောင်းလဲမှုများသည် ဒိုင်အလှည့်အသစ်တွင် သက်ရောက်မည်။'),
    h('p', { class: 'muted' }, 'ဂိမ်းဖွင့်/ပိတ်၊ Room ဖွင့်ခ နှင့် House wallet ကို Game Room စာမျက်နှာတွင် ထားရှိသည်။'),
    field('Player အနိုင်ငွေ အကောက် (%)', playerFee), field('ဒိုင်အမြတ် အကောက် (%)', bankerFee),
    h('h3', {}, 'လျော်ငွေ အဆ'),
    h('p', { class: 'muted' }, 'ပုံမှန် — ကပ်/အရောင်တူ၂: ၂ဆ · အရောင်တူ၃: ၃ဆ · ၃လုံးတူ: ၅ဆ'),
    field('အရောင်တူ ၂ / ကပ် အဆ', pairTimes),
    field('အရောင်တူ သုံးချပ် အဆ', threeSuitTimes),
    field('၃လုံးတူ အဆ', tripsTimes),
    field('Bot ဒိုင် မတည်ငွေ (point)', bankroll), field('အနည်းဆုံးလောင်းကြေး (%)', minimum), field('Bot mode', mode), manualRow, targetRow, field('ဖမ်းခြင်း ဖွင့်မည်', catchEnabled), h('button', { type: 'submit', class: 'btn btn-primary' }, 'သိမ်းမည်'));
  const cardSellers = h('section', { class: 'shan-card' },
    h('h2', {}, 'ဂိမ်းပွိုင့် ကဒ် ထုတ်ရောင်းခွင့်'),
    h('p', {}, 'Admin သည် အမြဲ ထုတ်ရောင်းနိုင်သည်။ Master တစ်ဦးစီကို ဤနေရာမှ ခွင့်ပြု / ပိတ်နိုင်သည်။'),
    h('p', {}, 'ပိတ်လိုက်ပါက ကဒ်အသစ် ထုတ်မရတော့ဘဲ ထုတ်ပြီး/ရောင်းပြီး ကဒ်များကို ဝယ်သူများ ဆက်အသုံးပြုနိုင်ပါသည်။'),
    masters.length === 0 ? h('p', {}, 'Master အကောင့် မရှိသေးပါ။') : h('div', {}, masters.map((master) => {
      const row = h('div', { class: 'shan-entry' });
      const paint = (on) => {
        const allow = h('button', { type: 'button', class: on ? 'btn btn-sm btn-good' : 'btn btn-sm', onclick: () => set(master, true) }, `${on ? '✓ ' : ''}ခွင့်ပြု`);
        const deny = h('button', { type: 'button', class: on ? 'btn btn-sm' : 'btn btn-sm btn-danger', onclick: () => set(master, false) }, `${on ? '' : '✓ '}ပိတ်`);
        row.replaceChildren(
          h('strong', {}, `${master.username}${master.name ? ` · ${master.name}` : ''}`),
          h('span', {}, on ? 'ကဒ် ထုတ်ရောင်းနိုင်သည်' : 'ကဒ် ထုတ်ရောင်းခွင့် မရှိ'),
          h('div', { class: 'shan-actions' }, allow, deny));
      };
      const set = async (target, on) => {
        try {
          const saved = await api.patch(`/users/${target.id}`, { point_card_access: on });
          target.point_card_access = saved.point_card_access;
          paint(Number(saved.point_card_access) === 1);
          toast(on ? `${target.username} ကို ကဒ်ထုတ်ရောင်းခွင့် ပေးပြီး` : `${target.username} ၏ ကဒ်ထုတ်ရောင်းခွင့် ပိတ်ပြီး`, 'good');
        } catch (e) { toast(`မသိမ်းနိုင်ပါ: ${e.message}`, 'bad'); }
      };
      paint(Number(master.point_card_access) === 1);
      return row;
    })));
  mount(main, pageHeader('ရှမ်းကိုးမီး Settings'), h('div', { class: 'shan-grid' }, form, cardSellers), shanStyles());
}
