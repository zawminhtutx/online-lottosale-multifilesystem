import { api } from '/common/js/api.js';
import { t } from '/common/js/i18n.js';
import { h, mount, pageHeader, toast, money, dateTime } from '/common/js/ui.js';
import { shanStyles, shanNumber as number, shanField as field } from '../shan-styles.js';

// Running the game room: the switch that opens and shuts the game itself, the rooms the house keeps
// open for anybody to walk into, what an hour of a player's own room costs, and the house wallet the
// game pays out of. The bot's own numbers and who may sell point cards stay on ရှမ်းကိုးမီး Settings.
export default async function gameRoom(main) {
  mount(main, pageHeader(t('Game Room')), h('p', {}, 'Loading…'));
  let wallet, gameMode, rent, publicRooms;
  try { [wallet, gameMode, rent, publicRooms] = await Promise.all([api.get('/shan/house-wallet'), api.get('/shan/game-mode'), api.get('/shan/room-settings'), api.get('/shan/public-rooms')]); }
  catch (e) { mount(main, pageHeader(t('Game Room')), h('p', {}, `ဖွင့်မရပါ: ${e.message}`), h('button', { onclick: () => gameRoom(main) }, 'ပြန်စမ်းမည်')); return; }

  // One switch for the game itself. Shutting it takes the game routes and the clock away, so it is
  // refused while a hand is in play or a stake is still held — the button says so rather than
  // failing silently. A hand still waiting for its first bet holds nothing and does not block it.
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
  const gameCard = h('section', { class: 'shan-card' },
    h('h2', {}, 'Game mode'),
    h('p', {}, 'ဖွင့်လိုက်မှ ကစားခန်းများ ဝင်နိုင်မည်။ ပိတ်လိုက်ပါက ကစားခန်းများနှင့် ဂိမ်းနာရီ ရပ်မည် — ကစားနေသောလက် ပြီးဆုံးပြီးမှ ပိတ်နိုင်သည်။'),
    gameButton, gameState);

  const hourPrice = number(rent.hour_price, 0, 100000000);
  const maxHours = number(rent.max_hours, 1, 24);
  const cashoutFee = number(rent.cashout_fee_percent, 0, 100);
  const betSeconds = number(rent.bet_seconds, 5, 180);
  const turnSeconds = number(rent.turn_seconds, 5, 120);
  const nextHandSeconds = number(rent.next_hand_seconds, 1, 120);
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
      rent = await api.put('/shan/room-settings', { hour_price: Number(hourPrice.value), max_hours: Number(maxHours.value),
        cashout_fee_percent: Number(cashoutFee.value), bet_seconds: Number(betSeconds.value),
        turn_seconds: Number(turnSeconds.value), next_hand_seconds: Number(nextHandSeconds.value) });
      paintRent();
      toast('Room ဖွင့်ခ သိမ်းပြီးပါပြီ', 'good');
    } catch (e) { toast(`မသိမ်းနိုင်ပါ: ${e.message}`, 'bad'); }
    finally { button.disabled = false; }
  } },
    h('h2', {}, 'Room ဖွင့်ခ၊ လောင်းချိန် နှင့် ပွိုင့်ပြန်လဲခ'),
    h('p', {}, 'Room ဖွင့်သူ၏ ဂိမ်းပွိုင့်မှ နာရီအလိုက် ကြိုတင် ဖြတ်မည်။ နာရီပြည့်လျှင် ကစားနေသောလက် ပြီးဆုံးပြီးချိန်တွင် room ပိတ်မည်။'),
    field('၁ နာရီ ဖွင့်ခ (point)', hourPrice),
    field('အများဆုံး ဝယ်နိုင်သော နာရီ', maxHours),
    field('လောင်းကြေး ထည့်ရမယ့် အချိန် (စက္ကန့်)', betSeconds),
    h('p', { class: 'muted' }, 'ဤအချိန်သည် အများဆုံး စောင့်ချိန် — ထိုးသားအားလုံး လောင်းကြေး ထည့်ပြီးပါက ၂ စက္ကန့်အတွင်း ဖဲဝေမည်။ ' +
      'ဤအချိန်အတွင်း မထည့်သူ့ကို အဲဒီလက် ချန်လွတ်မည်။ ကစားသမား တစ်ယောက်ထဲ ရှိပြီး မလောင်းဘဲ နေပါက ပွဲကို ရပ်ပြီး အဲဒီသူ့ကို ' +
      'room ထဲက ထုတ်မည် — ပြန်ဝင်မှ ပြန်ကစားနိုင်မည်။'),
    field('အလှည့် တစ်ခု အချိန် (စက္ကန့်)', turnSeconds),
    h('p', { class: 'muted' }, 'ကစားသမား ဖဲဆွဲ/ရပ်၊ ဒိုင်အလှည့်၊ နှင့် ဒိုင်လုပ်မည့်သူ ထိုင်ရမယ့် အချိန်။ ကုန်လွန်ပါက ဒိုင်ဖဲကို bot အဆုံးတိုင် ကစားပေးမည်။'),
    field('လက်နှစ်လက်အကြား အချိန် (စက္ကန့်)', nextHandSeconds),
    h('p', { class: 'muted' }, 'ဖဲသိမ်းပြီး ဤအချိန် အကြာမှာ နောက်လက် အလိုအလျောက် စမည် (၁–၁၂၀ စက္ကန့်၊ ပုံမှန် ၂)။'),
    field('ပွိုင့် → ငွေ ပြန်လဲခ (%)', cashoutFee),
    rentPreview,
    h('p', { class: 'muted' }, 'ပွိုင့် ၁ = ၁၀၀ ကျပ်။ ပြန်လဲသည့်အခါ အထက်ပါ % ကို ဖြတ်တောက်မည်ဖြစ်ကြောင်း player ကို ကစားခန်းတွင် ပြပြီးမှ အတည်ပြုခိုင်းသည်။'),
    h('button', { type: 'submit', class: 'btn btn-primary' }, 'သိမ်းမည်'));

  const amount = number('', 1, 1000000000), note = h('input', { type: 'text', maxlength: 255, required: true });
  let pendingKey, requestId, busy = false;
  async function move(action) {
    if (busy) return;
    if (!amount.reportValidity() || !note.reportValidity() || !note.value.trim()) { toast('ပမာဏနှင့် မှတ်ချက် ထည့်ပါ', 'bad'); return; }
    const key = JSON.stringify([action, amount.value, note.value.trim()]);
    if (key !== pendingKey) { pendingKey = key; requestId = `house_${crypto.randomUUID().replaceAll('-', '')}`; }
    busy = true; buttons.forEach(b => b.disabled = true);
    try { await api.post(`/shan/house-wallet/${action}`, { amount: Number(amount.value), note: note.value.trim(), request_id: requestId }); pendingKey = null; toast('House wallet စာရင်းသိမ်းပြီးပါပြီ', 'good'); await gameRoom(main); }
    catch (e) { toast(`လုပ်ဆောင်မရပါ: ${e.message}`, 'bad'); }
    finally { busy = false; buttons.forEach(b => b.disabled = false); }
  }
  const buttons = [h('button', { type: 'button', class: 'btn btn-primary', onclick: () => move('deposit') }, 'Point ဖြည့်'), h('button', { type: 'button', class: 'btn', onclick: () => move('withdraw') }, 'Point ထုတ်')];
  const history = h('div', {}, ...(wallet.transactions ?? []).map(row => h('div', { class: 'shan-entry' }, h('strong', {}, `${row.type} · ${money(row.amount)} point`), h('span', {}, `${dateTime(row.created_at)} · ${row.note ?? ''} · လက်ကျန် ${money(row.balance_after)}`))));
  const walletCard = h('section', { class: 'shan-card' },
    h('h2', {}, 'House wallet'),
    h('p', {}, `လက်ကျန်: ${money(wallet.balance)} point`),
    field('ဖြည့် / ထုတ်မည့် point', amount), field('မှတ်ချက်', note),
    h('div', { class: 'shan-actions' }, buttons),
    h('h3', {}, 'နောက်ဆုံး စာရင်းများ'), history);

  // The house's own rooms: anybody may walk into one, with no invitation and no rent. A ရိုးရိုး room
  // fixes what every banker puts up — the house bot included — so the minimum bet and the size of
  // the game are the same whoever takes the chair; in a VIP room whoever sits down names their own.
  // A player's own room is private and invitation-only, and is not arranged from here.
  const roomName = h('input', { type: 'text', maxlength: 60, placeholder: 'ဥပမာ: ရိုးရိုး ၁' });
  const roomType = h('select', {}, h('option', { value: 'normal' }, 'ရိုးရိုး — ဒိုင်တည်ငွေ သတ်မှတ်'), h('option', { value: 'vip' }, 'VIP — ဒိုင်လုပ်သူ စိတ်ကြိုက်'));
  const roomBankroll = number(5000, 50, 1000000000);
  const bankrollField = field('ဒိုင်တည်ငွေ (point)', roomBankroll);
  const paintType = () => { bankrollField.hidden = roomType.value !== 'normal'; roomBankroll.required = roomType.value === 'normal'; };
  roomType.addEventListener('change', paintType);
  paintType();
  const roomList = h('div', {});
  const paintRooms = () => {
    roomList.replaceChildren(publicRooms.length === 0
      ? h('p', { class: 'muted' }, 'အများသုံး ကစားခန်း မရှိသေးပါ — အောက်မှ ဖွင့်နိုင်သည်။')
      : h('div', {}, publicRooms.map((room) => {
          const banker = room.banker_is_bot === null || room.banker_is_bot === undefined ? 'ဒိုင် မရှိသေး'
            : `${room.banker_is_bot ? 'Bot ဒိုင်' : 'လူဒိုင်'} · လက် ${room.hands_played ?? 0}/၅ · မတည်ကျန် ${money(room.remaining_bankroll ?? 0)}`;
          return h('div', { class: 'shan-entry' },
            h('strong', {}, `#${room.id} ${room.name ?? ''} — ${room.room_type === 'normal' ? 'ရိုးရိုး' : 'VIP'}`),
            h('span', {}, `${room.room_type === 'normal' ? `ဒိုင်တည်ငွေ ${money(room.banker_bankroll)} point` : 'ဒိုင်တည်ငွေ ဒိုင်လုပ်သူ စိတ်ကြိုက်'} · ကစားသမား ${room.member_count}/${room.seats} · ${banker}`),
            h('div', { class: 'shan-actions' },
              h('button', { type: 'button', class: 'btn btn-sm', onclick: () => retype(room) }, room.room_type === 'normal' ? 'VIP ပြောင်းမည်' : 'ရိုးရိုး ပြောင်းမည်'),
              room.room_type === 'normal' ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => reprice(room) }, 'ဒိုင်တည်ငွေ ပြောင်း') : '',
              h('button', { type: 'button', class: 'btn btn-sm btn-danger', onclick: () => shut(room) }, 'ပိတ်မည်')));
        })));
  };
  const reload = async () => { publicRooms = await api.get('/shan/public-rooms'); paintRooms(); };
  const retype = async (room) => {
    const next = room.room_type === 'normal' ? 'vip' : 'normal';
    const payload = { room_type: next };
    if (next === 'normal') {
      const typed = prompt('ဒိုင်တည်ငွေ (point)', String(room.banker_bankroll ?? 5000));
      if (typed === null) return;
      payload.banker_bankroll = Number(typed);
    }
    try { await api.patch(`/shan/public-rooms/${room.id}`, payload); await reload(); toast('ကစားခန်း အမျိုးအစား ပြောင်းပြီးပါပြီ', 'good'); }
    catch (e) { toast(`မပြောင်းနိုင်ပါ: ${e.message}`, 'bad'); }
  };
  const reprice = async (room) => {
    const typed = prompt('ဒိုင်တည်ငွေ (point)', String(room.banker_bankroll ?? 5000));
    if (typed === null) return;
    try { await api.patch(`/shan/public-rooms/${room.id}`, { banker_bankroll: Number(typed) }); await reload(); toast('ဒိုင်တည်ငွေ သိမ်းပြီးပါပြီ', 'good'); }
    catch (e) { toast(`မသိမ်းနိုင်ပါ: ${e.message}`, 'bad'); }
  };
  const shut = async (room) => {
    if (!confirm(`#${room.id} ${room.name ?? ''} ကို ပိတ်မလား? ထဲမှာရှိသူများ ထွက်ရမည်။`)) return;
    try { await api.post(`/shan/public-rooms/${room.id}/close`, {}); await reload(); toast('ကစားခန်း ပိတ်ပြီးပါပြီ', 'good'); }
    catch (e) { toast(`ပိတ်မရပါ: ${e.message}`, 'bad'); }
  };
  paintRooms();
  const roomsForm = h('form', { class: 'shan-card', onsubmit: async (event) => {
    event.preventDefault();
    const button = roomsForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const payload = { room_type: roomType.value };
      if (roomName.value.trim()) payload.name = roomName.value.trim();
      if (roomType.value === 'normal') payload.banker_bankroll = Number(roomBankroll.value);
      await api.post('/shan/public-rooms', payload);
      roomName.value = '';
      await reload();
      toast('အများသုံး ကစားခန်း ဖွင့်ပြီးပါပြီ', 'good');
    } catch (e) { toast(`ဖွင့်မရပါ: ${e.message}`, 'bad'); }
    finally { button.disabled = false; }
  } },
    h('h2', {}, 'အများသုံး ကစားခန်းများ'),
    h('p', {}, 'ဤခန်းများကို ကစားသမားတိုင်း ဖိတ်စာ မလိုဘဲ ဝင်ကစားနိုင်သည်။ ကစားသမား ကိုယ်တိုင် ဆောက်သော ခန်းမှာ private — ဖိတ်ထားသူများသာ ဝင်နိုင်သည်။'),
    roomList,
    h('h3', {}, 'ခန်းအသစ် ဖွင့်မည်'),
    field('ခန်းအမည်', roomName),
    field('အမျိုးအစား', roomType),
    bankrollField,
    h('p', { class: 'muted' }, 'ရိုးရိုး — ဒိုင်လုပ်သူတိုင်း (bot အပါအဝင်) ဤတည်ငွေအတိအကျ ထည့်ရမည်။ VIP — ဒိုင်လုပ်သူ ကိုယ်တိုင် တည်ငွေ သတ်မှတ်မည်။ ' +
      'အမျိုးအစား / တည်ငွေ ပြောင်းလဲမှုကို ပွဲပြီးချိန်တွင်သာ လုပ်နိုင်သည်။'),
    h('button', { type: 'submit', class: 'btn btn-primary' }, 'ကစားခန်း ဖွင့်မည်'));

  mount(main, pageHeader(t('Game Room')), h('div', { class: 'shan-grid' }, gameCard, roomsForm, rentForm, walletCard), shanStyles());
}
