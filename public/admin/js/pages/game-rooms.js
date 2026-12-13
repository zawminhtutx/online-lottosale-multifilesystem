import { api } from '/common/js/api.js';
import { closedRoomsSection } from './closed-game-rooms.js';
import { h, mount, pageHeader, table, toast, money, dateTime, field, input, select, openModal, confirmDialog }
  from '/common/js/ui.js';

// The house's own rooms. Anybody walks into one, with no invitation and no rent: that is what makes
// them the house's rather than a player's, whose room is private and invitation-only and is never
// arranged from here (docs/shan-rules.md, "Two kinds of room").
//
//   ရိုးရိုး  the admin's bankroll figure, exactly, for every banker who takes the chair — the house
//          bot included, so one room means one size of game and one minimum bet (a tenth of it).
//   VIP    whoever sits down names their own, as at a player's table.
//
// Each room also says who banks it, which used to be one switch for the whole system:
//
//   အလှည့်ကျ ဒိုင်      the chair goes round the players, the bot taking it only while there are
//                  fewer than three of them;
//   Bot တစ်ဦးတည်း ဒိုင်  the house bot banks every game here, however many players are in.
//
// The list comes first because that is the question being asked most of the time — which tables are
// open, and who is at them. Opening a room is one button above it.

const typeLabel = (type) => (type === 'normal' ? 'ရိုးရိုး' : 'VIP');
const bankerModeLabel = (mode) => (mode === 'bot_only' ? 'Bot တစ်ဦးတည်း ဒိုင်' : 'အလှည့်ကျ ဒိုင်');
const DEFAULT_BANKROLL = 5000;

// What the room's own turn says, if it has one: bot or player, how far through its five hands, and
// what it has left to pay winners with. The rotation turns on that last figure reaching nought.
export function bankerLine(room) {
  if (room.banker_is_bot === null || room.banker_is_bot === undefined) return 'ဒိုင် မရှိသေး';
  const who = room.banker_is_bot ? 'Bot ဒိုင်' : 'လူဒိုင်';
  return `${who} · လက် ${room.hands_played ?? 0}/၅ · မတည်ကျန် ${money(room.remaining_bankroll ?? 0)}`;
}

// The one form behind both buttons: opening a room and changing one ask for the same things. A VIP
// room has no figure to ask for, so that field goes away with the type.
function roomForm(room) {
  const bankroll = input('banker_bankroll', { type: 'number', min: 50, max: 1000000000,
    value: String(room?.banker_bankroll ?? DEFAULT_BANKROLL) });
  const bankrollField = field('ဒိုင်တည်ငွေ (point)', bankroll,
    'ဒိုင်လုပ်သူတိုင်း — bot အပါအဝင် — ဤတည်ငွေအတိအကျ ထည့်ရမည်။ အနည်းဆုံးလောင်းကြေးသည် ဤတည်ငွေ၏ ၁၀% ဖြစ်သည်။');
  const type = select('room_type', [['normal', 'ရိုးရိုး'], ['vip', 'VIP']],
    room?.room_type ?? 'normal');
  const paint = () => {
    bankrollField.hidden = false;
    bankroll.required = true;
  };
  type.addEventListener('change', paint);
  paint();
  const bankerMode = select('banker_mode', [['rotation', 'အလှည့်ကျ ဒိုင် — ကစားသမားများ အလှည့်ကျ'], ['bot_only', 'Bot တစ်ဦးတည်း ဒိုင် — bot သာ ဒိုင်လုပ်မည်']],
    room?.banker_mode ?? 'rotation');
  const body = h('div', {},
    field('ခန်းအမည်', input('name', { type: 'text', maxlength: 60, placeholder: 'ဥပမာ: ရိုးရိုး ၁', value: room?.name ?? '' })),
    field('အမျိုးအစား', type),
    field('ဒိုင်စနစ်', bankerMode,
      'အလှည့်ကျ — ကစားသမား ၃ ဦးအောက်တွင်သာ bot ဒိုင်ဝင်မည်။ Bot တစ်ဦးတည်း — ကစားသမား ၃ ဦးထက် ပိုနေလျှင်လည်း bot သာ ဒိုင်လုပ်မည်။'),
    bankrollField);
  // The server takes no bankroll for a VIP room at all, and a blank name means "no name".
  const payload = (values) => ({
    room_type: values.room_type,
    banker_mode: values.banker_mode,
    banker_bankroll: Number(values.banker_bankroll),
    ...(room ? { name: values.name.trim() } : values.name.trim() ? { name: values.name.trim() } : {}),
  });
  return { body, payload };
}

export default async function gameRooms(main) {
  mount(main, pageHeader('ကစားခန်းများ'), h('p', {}, 'Loading…'));
  let rooms, closed;
  try { [rooms, closed] = await Promise.all([api.get('/shan/rooms-admin'), api.get('/admin-game-rooms/shan/closed')]); }
  catch (e) {
    mount(main, pageHeader('ကစားခန်းများ'), h('p', {}, `ဖွင့်မရပါ: ${e.message}`),
      h('button', { class: 'btn', onclick: () => gameRooms(main) }, 'ပြန်စမ်းမည်'));
    return;
  }

  const reload = () => gameRooms(main);

  const rentSettings = async () => {
    const games = [['russian', 'ရာရှင်'], ['rummy', 'ပိုကာ'], ['big2', 'Big 2'], ['boogyi', 'ဘူကြီး']];
    try {
      const current = await Promise.all(games.map(([game]) => api.get(`/private-room-rent/${game}/terms`)));
      openModal({ title: 'Private room အခန်းခ (တစ်နာရီ point)',
        body: h('div', {}, ...games.map(([game, label], index) => field(label,
          input(game, { type: 'number', min: 0, max: 1000000000, required: true, value: String(current[index].hour_price) })))),
        submitLabel: 'သိမ်းမည်',
        onSubmit: async (values) => {
          for (const [game] of games) await api.put(`/private-room-rent/${game}/terms`, { hour_price: Number(values[game]) });
          toast('အခန်းခ သိမ်းပြီးပါပြီ', 'good');
        },
      });
    } catch (e) { toast(`အခန်းခ ဖတ်မရပါ: ${e.message}`, 'bad'); }
  };

  const openNew = () => {
    const { body, payload } = roomForm(null);
    openModal({
      title: 'ကစားခန်း အသစ်',
      body,
      submitLabel: 'ဖွင့်မည်',
      onSubmit: async (values) => {
        await api.post('/shan/public-rooms', payload(values));
        toast('အများသုံး ကစားခန်း ဖွင့်ပြီးပါပြီ', 'good');
        await reload();
      },
    });
  };

  // Retyping a room, repricing it or renaming it: refused by the server while a turn is being
  // played, because the players sat down on the figures they were shown.
  const edit = (room) => {
    const { body, payload } = roomForm(room);
    openModal({
      title: `ကစားခန်း #${room.id} ပြင်မည်`,
      body,
      submitLabel: 'သိမ်းမည်',
      onSubmit: async (values) => {
        await api.patch(`/shan/public-rooms/${room.id}`, payload(values));
        toast('ကစားခန်း သိမ်းပြီးပါပြီ', 'good');
        await reload();
      },
    });
  };

  // Shutting a room takes it out of the lobby for good. It waits for a hand in play, so no stake is
  // lost, and a bot's turn is closed so the house gets its bankroll back.
  const remove = async (room) => {
    const ok = await confirmDialog(
      `#${room.id} ${room.name ?? ''} ကို ပိတ်မလား? လက်ရှိပွဲပြီးမှ ပိတ်နိုင်ပါမည်။`,
      { title: 'ကစားခန်း ပိတ်မည်', confirmLabel: 'ပိတ်မည်' });
    if (!ok) return;
    try {
      await api.post(`/shan/rooms-admin/${room.id}/close`, {});
      toast('ကစားခန်း ပိတ်ပြီးပါပြီ', 'good');
      await reload();
    } catch (e) { toast(`ဖျက်မရပါ: ${e.message}`, 'bad'); }
  };

  const list = table([
    { label: '#', render: (room) => `#${room.id}` },
    { label: 'ခန်းအမည်', render: (room) => room.name ?? '—' },
    { label: 'အမျိုးအစား', render: (room) => room.is_public ? `အများသုံး ${typeLabel(room.room_type)}` : 'Player room' },
    { label: 'ဒိုင်တည်ငွေ', align: 'right',
      render: (room) => room.is_public && room.banker_bankroll != null ? `${money(room.banker_bankroll)} point` : '—' },
    { label: 'ဒိုင်စနစ်', render: (room) => room.is_public ? bankerModeLabel(room.banker_mode) : 'အလှည့်ကျ' },
    { label: 'ကစားသမား', align: 'right', render: (room) => `${room.member_count}/6` },
    { label: 'ဒိုင်', render: bankerLine },
    { label: 'ဖွင့်သည့်အချိန်', render: (room) => dateTime(room.created_at) },
    { label: '', render: (room) => h('div', { class: 'actions' },
        room.kind === 'public' ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => edit(room) }, 'ပြင်မည်') : null,
        h('button', { type: 'button', class: 'btn btn-sm btn-danger', onclick: () => remove(room) }, 'ပိတ်မည်')) },
  ], rooms, { empty: 'အများသုံး ကစားခန်း မရှိသေးပါ — "ခန်းအသစ်" ကို နှိပ်ပါ။' });

  mount(main,
    pageHeader('ရှမ်းကိုးမီး ကစားခန်းများ',
      'အများသုံးနှင့် player ဖွင့်ထားသော room များကို ကြည့်ရှု၍ ပိတ်နိုင်သည်။ ပွဲကစားဆဲဖြစ်လျှင် ငွေရှင်းပြီးမှ ပိတ်ပါ။',
      h('button', { type: 'button', class: 'btn btn-primary', onclick: openNew }, '+ ခန်းအသစ်')),
    h('button', { type: 'button', class: 'btn', onclick: rentSettings }, 'Private room အခန်းခ သတ်မှတ်မည်'),
    list, closedRoomsSection('shan', closed, reload));
}
