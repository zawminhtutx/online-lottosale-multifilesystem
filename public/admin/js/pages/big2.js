import { api } from '/common/js/api.js';
import { closedRoomsSection } from './closed-game-rooms.js';
import { confirmDialog, dateTime, field, h, input, money, mount, openModal, pageHeader, select, table, toast }
  from '/common/js/ui.js';

// ဘစ်ဂျူး (Big 2) — the house's second game, arranged from here: whether it is offered at all, what
// a game costs, and the house's own tables (docs/big2-rules.md).
//
// There is no banker in this game: two to four players settle with each other out of the game point
// wallet, so what the admin sets is the *rate* rather than a bankroll —
//
//   ကဒ်တစ်ချပ်     what a card still in a loser's hand costs when somebody else goes out. Eight cards
//                 left doubles it, ten trebles it and a hand never played at all is four times over;
//   ပွဲဝင်ကြေး     entry money every player puts in, which the winner takes. Either or both.
//   ပတ်လှည့်ရှင်း  whether every player settles with every other — so a player left holding two cards
//                 still collects from one holding ten — or only the winner collects.
//
// The house's cut is of the **pot** the winner collects and of nothing else: what the players win
// off each other's cards is between them, so a table played for a rate a card alone earns the house
// nothing (services/big2-settlement.js).
//
// The figures here are the default a player is offered when they open a table of their own and the
// ceiling they cannot go above; the house's own tables are set exactly, row by row.

const settleLabel = (all) => (all ? 'ပတ်လှည့်ရှင်း' : 'နိုင်သူသာ ရှင်း');

// The one form behind both buttons: opening a house table and changing one.
function roomForm(room, settings) {
  const seats = select('seats', [[2, '၂ ဦး'], [3, '၃ ဦး'], [4, '၄ ဦး']], String(room?.seats ?? 4));
  const perCard = input('per_card', { type: 'number', min: 0, max: settings.per_card_max,
    value: String(room?.per_card ?? settings.per_card) });
  const baseStake = input('base_stake', { type: 'number', min: 0, max: settings.base_stake_max,
    value: String(room?.base_stake ?? settings.base_stake) });
  const settleAll = select('settle_all', [['1', 'ပတ်လှည့်ရှင်း — အားလုံး အချင်းချင်း'], ['0', 'နိုင်သူသာ ရှင်းယူမည်']],
    (room ? room.settle_all : settings.settle_all) ? '1' : '0');
  const body = h('div', {},
    field('စားပွဲအမည်', input('name', { type: 'text', maxlength: 60, placeholder: 'ဥပမာ: ဘစ်ဂျူး ၁', value: room?.name ?? '' })),
    field('ထိုင်ခုံ', seats),
    field('ကဒ်တစ်ချပ် (point)', perCard, `အများဆုံး ${money(settings.per_card_max)} — ၀ ထားပါက ပွဲဝင်ကြေးသာ`),
    field('ပွဲဝင်ကြေး (point)', baseStake, `အများဆုံး ${money(settings.base_stake_max)} — မလိုပါက ၀`),
    field('ငွေရှင်းစနစ်', settleAll));
  const payload = (values) => ({
    seats: Number(values.seats),
    per_card: Number(values.per_card),
    base_stake: Number(values.base_stake),
    settle_all: values.settle_all === '1',
    ...(room ? { name: values.name.trim() } : values.name.trim() ? { name: values.name.trim() } : {}),
  });
  return { body, payload };
}

export const big2Settings = (main) => renderBig2(main, true);
export default function big2(main) { return renderBig2(main, false); }
async function renderBig2(main, settingsOnly) {
  mount(main, pageHeader('ဘစ်ဂျူး (Big 2)'), h('p', {}, 'Loading…'));
  let settings;
  let rooms, closed;
  try {
    [settings, rooms, closed] = await Promise.all([api.get('/big2/settings'), api.get('/big2/rooms-admin'), api.get('/admin-game-rooms/big2/closed')]);
  } catch (e) {
    mount(main, pageHeader('ဘစ်ဂျူး (Big 2)'), h('p', {}, `ဖွင့်မရပါ: ${e.message}`));
    return;
  }

  const rerender = () => renderBig2(main, settingsOnly);

  // ---- the settings card
  const enabled = h('input', { type: 'checkbox', checked: settings.enabled });
  const perCard = input('per_card', { type: 'number', min: 0, value: String(settings.per_card) });
  const perCardMax = input('per_card_max', { type: 'number', min: 0, value: String(settings.per_card_max) });
  const baseStake = input('base_stake', { type: 'number', min: 0, value: String(settings.base_stake) });
  const baseStakeMax = input('base_stake_max', { type: 'number', min: 0, value: String(settings.base_stake_max) });
  const settleAll = select('settle_all', [['1', 'ပတ်လှည့်ရှင်း — အားလုံး အချင်းချင်း'], ['0', 'နိုင်သူသာ ရှင်းယူမည်']],
    settings.settle_all ? '1' : '0');
  const feePercent = input('fee_percent', { type: 'number', min: 0, max: 100, value: String(settings.fee_percent) });
  const turnSeconds = input('turn_seconds', { type: 'number', min: 5, max: 180, value: String(settings.turn_seconds) });

  const form = h('form', { class: 'card', onsubmit: async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api.put('/big2/settings', {
        enabled: enabled.checked,
        per_card: Number(perCard.value),
        per_card_max: Number(perCardMax.value),
        base_stake: Number(baseStake.value),
        base_stake_max: Number(baseStakeMax.value),
        settle_all: settleAll.value === '1',
        fee_percent: Number(feePercent.value),
        turn_seconds: Number(turnSeconds.value),
      });
      toast('ဘစ်ဂျူး settings သိမ်းပြီး — အများသုံး စားပွဲများတွင် နောက်ပွဲမှ အသက်ဝင်မည်', 'good');
      rerender();
    } catch (e) {
      toast(`မသိမ်းနိုင်ပါ: ${e.message}`, 'bad');
      button.disabled = false;
    }
  } },
    h('h2', {}, 'ဂိမ်း Settings'),
    h('p', { class: 'muted' }, 'ပြောင်းလဲမှုသည် ကစားနေဆဲပွဲကို မထိပါ — အများသုံး စားပွဲများတွင် နောက်ပွဲမှ အသက်ဝင်မည်။'),
    field('ကစားသမားများအတွက် ဖွင့်မည်', enabled, 'ပိတ်ထားပါက user app တွင် ဘစ်ဂျူး စားပွဲများ မပေါ်ပါ'),
    field('ကဒ်တစ်ချပ် (point)', perCard, 'ကစားသမား စားပွဲဖွင့်ရာတွင် ပေးထားမည့် ပမာဏ'),
    field('ကဒ်တစ်ချပ် အများဆုံး', perCardMax, 'ကစားသမား ဤထက် ပိုမသတ်မှတ်နိုင်ပါ'),
    field('ပွဲဝင်ကြေး (point)', baseStake, 'မလိုပါက ၀ — ထည့်ပါက နိုင်သူ အကုန်ယူမည်'),
    field('ပွဲဝင်ကြေး အများဆုံး', baseStakeMax),
    field('ငွေရှင်းစနစ်', settleAll,
      'ပတ်လှည့်ရှင်း — ကစားသမားအားလုံး အချင်းချင်း ကဒ်ကျန်ကွာဟမှုအလိုက် ရှင်းမည်။ နိုင်သူသာ — ရှုံးသူတိုင်း မိမိကဒ်အတွက် နိုင်သူကို ပေးမည်'),
    field('အကောက် (%)', feePercent, 'နိုင်သူ ရသော ပွဲဝင်ကြေး ပြေမှသာ ကောက်မည် — ကဒ်နှုန်းမှ ရသောငွေမှ မကောက်ပါ'),
    field('အလှည့် အချိန် (စက္ကန့်)', turnSeconds, 'ဤအချိန်အတွင်း မချပါက စားပွဲက အလိုအလျောက် ဖြတ်ပေးမည်'),
    h('button', { type: 'submit', class: 'btn btn-primary' }, 'သိမ်းမည်'));

  if (settingsOnly) {
    mount(main, pageHeader('ဘစ်ဂျူး Settings'), form);
    return;
  }

  // ---- the house's own tables
  const openNew = () => {
    const { body, payload } = roomForm(null, settings);
    openModal({
      title: 'အများသုံး စားပွဲ ဖွင့်မည်',
      body,
      submitLabel: 'ဖွင့်မည်',
      onSubmit: async (values) => {
        await api.post('/big2/rooms-admin', payload(values));
        toast('စားပွဲ ဖွင့်ပြီးပါပြီ', 'good');
        rerender();
      },
    });
  };

  const edit = (room) => {
    const { body, payload } = roomForm(room, settings);
    openModal({
      title: `စားပွဲ #${room.id} ပြင်မည်`,
      body,
      submitLabel: 'သိမ်းမည်',
      onSubmit: async (values) => {
        await api.patch(`/big2/rooms-admin/${room.id}`, payload(values));
        toast('စားပွဲ ပြင်ပြီးပါပြီ', 'good');
        rerender();
      },
    });
  };

  const remove = async (room) => {
    const ok = await confirmDialog(`စားပွဲ #${room.id} ကို ပိတ်မလား? ထိုင်ထားသူများ ထွက်ရမည်။`,
      { title: 'စားပွဲ ပိတ်မည်', confirmLabel: 'ပိတ်မည်', danger: true });
    if (!ok) return;
    try {
      await api.post(`/big2/rooms-admin/${room.id}/close`);
      toast('စားပွဲ ပိတ်ပြီးပါပြီ', 'good');
      rerender();
    } catch (e) {
      toast(`ပိတ်မရပါ: ${e.message}`, 'bad');
    }
  };

  const columns = [
    { label: '#', render: (room) => `#${room.id}` },
    { label: 'အမည်', render: (room) => room.name ?? '—' },
    { label: 'ထိုင်ခုံ', align: 'right', render: (room) => `${room.member_count}/${room.seats}` },
    { label: 'ကဒ်တစ်ချပ်', align: 'right', render: (room) => money(room.per_card) },
    { label: 'ပွဲဝင်ကြေး', align: 'right', render: (room) => (room.base_stake ? money(room.base_stake) : '—') },
    { label: 'ငွေရှင်းစနစ်', render: (room) => settleLabel(room.settle_all) },
    { label: 'အခြေအနေ', render: (room) => (room.playing ? 'ကစားနေသည်' : 'အလွတ်') },
    { label: 'ဖွင့်သည့်အချိန်', render: (room) => dateTime(room.created_at) },
    { label: '', render: (room) => h('div', { class: 'actions' },
      room.kind === 'public' ? h('button', { class: 'btn btn-sm', onclick: () => edit(room) }, 'ပြင်') : null,
      h('button', { class: 'btn btn-sm btn-danger', onclick: () => remove(room) }, 'ပိတ်')) },
  ];

  const houseRooms = rooms.filter((room) => room.kind === 'public');
  const playerRooms = rooms.filter((room) => room.kind !== 'public');

  mount(main,
    pageHeader('ဘစ်ဂျူး (Big 2)',
      'ဒိုင်မရှိသော ကစားနည်း — ကစားသမား ၂ မှ ၄ ဦး အချင်းချင်း ရှင်းသည်။ ဖဲ ၁၃ ချပ်စီ၊ အရင်ကုန်သူ နိုင်သည်။',
      h('button', { class: 'btn btn-primary', onclick: openNew }, '+ စားပွဲအသစ်')),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', {}, 'အများသုံး စားပွဲများ')),
      table(columns, houseRooms, { empty: 'အများသုံး စားပွဲ မရှိသေးပါ — "စားပွဲအသစ်" ကို နှိပ်ပါ။' })),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', {}, 'ကစားသမား ဖွင့်ထားသော စားပွဲများ')),
      table(columns, playerRooms, { empty: 'ကစားသမား ဖွင့်ထားသော စားပွဲ မရှိပါ' })),
    closedRoomsSection('big2', closed, rerender),
    h('p', { class: 'muted' },
      'ကဒ်ကျန် ၈ ချပ်အထက် ၂ ဆ၊ ၁၀ ချပ်အထက် ၃ ဆ၊ ၁၃ ချပ် (ဖဲမချရသူ) ၄ ဆ ပေးရမည်။ '
      + 'ပွဲစမည်ဆိုသည်နှင့် ဆုံးရှုံးနိုင်သည့် အမြင့်ဆုံးပမာဏကို ကစားသမားတိုင်း၏ ပွိုင့်မှ ကြိုဖြတ်ထားမည် — ပွဲပြီးမှ ပြန်ရှင်းမည်။'));
}
