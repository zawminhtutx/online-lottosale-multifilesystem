import { api } from '/common/js/api.js';
import { h, mount, pageHeader, toast, money, dateTime } from '/common/js/ui.js';

export default async function shanSettings(main) {
  mount(main, pageHeader('ရှမ်းကိုးမီး Settings'), h('p', {}, 'Loading…'));
  let settings, wallet, gameMode, masters, rent;
  try { [settings, wallet, gameMode, masters, rent] = await Promise.all([api.get('/shan/settings'), api.get('/shan/house-wallet'), api.get('/shan/game-mode'), api.get('/users?role=master'), api.get('/shan/room-settings')]); }
  catch (e) { mount(main, pageHeader('ရှမ်းကိုးမီး Settings'), h('p', {}, `ဖွင့်မရပါ: ${e.message}`), h('button', { onclick: () => shanSettings(main) }, 'ပြန်စမ်းမည်')); return; }
  const number = (value, min, max) => h('input', { type: 'number', required: true, min, max, step: 1, value });
  const choose = (value, options) => h('select', { value }, options.map(([v, label]) => h('option', { value: v }, label)));
  const field = (label, input) => h('label', { class: 'shan-field' }, h('span', {}, label), input);
  // One switch for the game itself. Shutting it takes the game routes and the clock away, so it is
  // refused while a hand is in play — the button says so rather than failing silently.
  const gameState = h('p', { class: 'muted' });
  const gameButton = h('button', { type: 'button', class: 'btn btn-primary' });
  const paintGame = () => {
    gameButton.textContent = gameMode.enabled ? 'Game mode ပိတ်မည်' : 'Game mode ဖွင့်မည်';
    gameButton.className = gameMode.enabled ? 'btn btn-danger' : 'btn btn-primary';
    gameButton.disabled = Boolean(gameMode.enabled && (gameMode.busy || gameMode.forced_on));
    gameState.textContent = gameMode.enabled
      ? (gameMode.forced_on
          ? 'Game mode ဖွင့်ထားသည် — server environment (SHAN_ONLINE_GAME=1) မှ ဖွင့်ထားသဖြင့် ဤနေရာမှ ပိတ်လို့မရပါ။'
          : gameMode.busy
            ? 'Game mode ဖွင့်ထားသည် — ကစားနေသောလက်များ ရှိနေသဖြင့် ယခု ပိတ်လို့မရပါ။ ပြီးဆုံးမှ ပြန်စမ်းပါ။'
            : 'Game mode ဖွင့်ထားသည် — user၊ master နှင့် agent အားလုံး ကစားနိုင်သည်။')
      : 'Game mode ပိတ်ထားသည် — ကစားခန်းများ ဝင်လို့မရပါ။';
  };
  gameButton.addEventListener('click', async () => {
    const turningOff = gameMode.enabled;
    gameButton.disabled = true;
    try {
      await api.post(`/shan/game-mode/${turningOff ? 'disable' : 'enable'}`, {});
      gameMode = await api.get('/shan/game-mode');
      paintGame();
      toast(turningOff ? 'Game mode ပိတ်ပြီးပါပြီ' : 'Game mode ဖွင့်ပြီးပါပြီ', 'good');
    } catch (e) {
      gameMode = await api.get('/shan/game-mode').catch(() => gameMode);
      paintGame();
      toast(`${turningOff ? 'ပိတ်မရပါ' : 'ဖွင့်မရပါ'}: ${e.message}`, 'bad');
    }
  });
  paintGame();
  const bankroll = number(settings.bankroll, 50, 1000000000);
  const minimum = number(settings.minimum_bet_percent, 1, 33);
  const playerFee = number(settings.player_win_fee_percent, 0, 100);
  const bankerFee = number(settings.banker_profit_fee_percent, 0, 100);
  const bankerMode = choose(settings.banker_mode, [['rotation', 'အလှည့်ကျ ဒိုင်'], ['bot_only', 'Bot တစ်ဦးတည်း ဒိုင်']]);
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
    const payload = { bankroll: Number(bankroll.value), minimum_bet_percent: Number(minimum.value), player_win_fee_percent: Number(playerFee.value), banker_profit_fee_percent: Number(bankerFee.value), banker_mode: bankerMode.value, mode: mode.value, stand_at: settings.stand_at, catch_enabled: catchEnabled.checked };
    if (mode.value === 'manual') payload.draw_points = draws.flatMap((input, i) => input.checked ? [i] : []);
    if (mode.value === 'target') payload.player_win_target = Number(target.value);
    const button = form.querySelector('button[type="submit"]'); button.disabled = true;
    try { settings = await api.put('/shan/settings', payload); toast('Settings သိမ်းပြီးပါပြီ', 'good'); }
    catch (e) { toast(`မသိမ်းနိုင်ပါ: ${e.message}`, 'bad'); }
    finally { button.disabled = false; }
  } }, h('h2', {}, 'Game settings'), gameButton, gameState, h('p', {}, 'အကောက်နှုန်း၊ ဒိုင်စနစ်နှင့် အနည်းဆုံးလောင်းကြေး ပြောင်းလဲမှုများသည် ဒိုင်အလှည့်အသစ်တွင် သက်ရောက်မည်။'),
  field('Player အနိုင်ငွေ အကောက် (%)', playerFee), field('ဒိုင်အမြတ် အကောက် (%)', bankerFee), field('ဒိုင်စနစ်', bankerMode), field('Bot ဒိုင် မတည်ငွေ (point)', bankroll), field('အနည်းဆုံးလောင်းကြေး (%)', minimum), field('Bot mode', mode), manualRow, targetRow, field('ဖမ်းခြင်း ဖွင့်မည်', catchEnabled), h('button', { type: 'submit', class: 'btn btn-primary' }, 'သိမ်းမည်'));
  const amount = number('', 1, 1000000000), note = h('input', { type: 'text', maxlength: 255, required: true });
  let pendingKey, requestId, busy = false;
  async function move(action) {
    if (busy) return;
    if (!amount.reportValidity() || !note.reportValidity() || !note.value.trim()) { toast('ပမာဏနှင့် မှတ်ချက် ထည့်ပါ', 'bad'); return; }
    const key = JSON.stringify([action, amount.value, note.value.trim()]);
    if (key !== pendingKey) { pendingKey = key; requestId = `house_${crypto.randomUUID().replaceAll('-', '')}`; }
    busy = true; buttons.forEach(b => b.disabled = true);
    try { await api.post(`/shan/house-wallet/${action}`, { amount: Number(amount.value), note: note.value.trim(), request_id: requestId }); pendingKey = null; toast('House wallet စာရင်းသိမ်းပြီးပါပြီ', 'good'); await shanSettings(main); }
    catch (e) { toast(`လုပ်ဆောင်မရပါ: ${e.message}`, 'bad'); }
    finally { busy = false; buttons.forEach(b => b.disabled = false); }
  }
  const buttons = [h('button', { type: 'button', class: 'btn btn-primary', onclick: () => move('deposit') }, 'Point ဖြည့်'), h('button', { type: 'button', class: 'btn', onclick: () => move('withdraw') }, 'Point ထုတ်')];
  const hourPrice = number(rent.hour_price, 0, 100000000);
  const maxHours = number(rent.max_hours, 1, 24);
  const cashoutFee = number(rent.cashout_fee_percent, 0, 100);
  const rentPreview = h('p', { class: 'muted' });
  const paintRent = () => {
    const price = Number(hourPrice.value);
    const hours = Number(maxHours.value);
    rentPreview.textContent = price === 0
      ? 'ဖွင့်ခ ၀ ဖြစ်နေသဖြင့် room များ အခမဲ့ ဖြစ်ပြီး အချိန်ကန့်သတ်ချက် မရှိပါ။'
      : `${hours} နာရီအထိ ဝယ်နိုင်မည် — ၁ နာရီ ${money(price)} point၊ ${hours} နာရီ ${money(price * hours)} point။ နာရီပြည့်ပါက room အလိုအလျောက် ပိတ်မည်။`;
  };
  for (const input of [hourPrice, maxHours]) input.addEventListener('input', paintRent);
  paintRent();
  const rentForm = h('form', { class: 'shan-card', onsubmit: async (event) => {
    event.preventDefault();
    const button = rentForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      rent = await api.put('/shan/room-settings', { hour_price: Number(hourPrice.value), max_hours: Number(maxHours.value), cashout_fee_percent: Number(cashoutFee.value) });
      paintRent();
      toast('Room ဖွင့်ခ သိမ်းပြီးပါပြီ', 'good');
    } catch (e) { toast(`မသိမ်းနိုင်ပါ: ${e.message}`, 'bad'); }
    finally { button.disabled = false; }
  } },
    h('h2', {}, 'Room ဖွင့်ခ နှင့် ပွိုင့်ပြန်လဲခ'),
    h('p', {}, 'Room ဖွင့်သူ၏ ဂိမ်းပွိုင့်မှ နာရီအလိုက် ကြိုတင် ဖြတ်မည်။ နာရီပြည့်လျှင် ကစားနေသောလက် ပြီးဆုံးပြီးချိန်တွင် room ပိတ်မည်။'),
    field('၁ နာရီ ဖွင့်ခ (point)', hourPrice),
    field('အများဆုံး ဝယ်နိုင်သော နာရီ', maxHours),
    field('ပွိုင့် → ငွေ ပြန်လဲခ (%)', cashoutFee),
    rentPreview,
    h('p', { class: 'muted' }, 'ပွိုင့် ၁ = ၁၀၀ ကျပ်။ ပြန်လဲသည့်အခါ အထက်ပါ % ကို ဖြတ်တောက်မည်ဖြစ်ကြောင်း player ကို ကစားခန်းတွင် ပြပြီးမှ အတည်ပြုခိုင်းသည်။'),
    h('button', { type: 'submit', class: 'btn btn-primary' }, 'သိမ်းမည်'));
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
  const history = h('div', {}, ...(wallet.transactions ?? []).map(row => h('div', { class: 'shan-entry' }, h('strong', {}, `${row.type} · ${money(row.amount)} point`), h('span', {}, `${dateTime(row.created_at)} · ${row.note ?? ''} · လက်ကျန် ${money(row.balance_after)}`))));
  mount(main, pageHeader('ရှမ်းကိုးမီး Settings'), h('div', { class: 'shan-grid' }, form, h('section', { class: 'shan-card' }, h('h2', {}, 'House wallet'), h('p', {}, `လက်ကျန်: ${money(wallet.balance)} point`), field('ဖြည့် / ထုတ်မည့် point', amount), field('မှတ်ချက်', note), h('div', { class: 'shan-actions' }, buttons), h('h3', {}, 'နောက်ဆုံး စာရင်းများ'), history), rentForm, cardSellers), h('style', {}, `.shan-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:20px;max-width:1100px}.shan-card{padding:20px;background:var(--color-surface,#fff);border:1px solid #ddd;border-radius:12px}.shan-field{display:flex;flex-direction:column;gap:6px;margin:12px 0}.shan-field input:not([type=checkbox]),.shan-field select{width:100%;padding:8px}.shan-draws,.shan-actions{display:flex;flex-wrap:wrap;gap:12px}.shan-entry{padding:10px 0;border-bottom:1px solid #ddd}.shan-entry span{display:block;font-size:12px}.shan-card [hidden]{display:none}`));
}
