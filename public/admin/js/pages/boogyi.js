import { api } from '/common/js/api.js';
import { closedRoomsSection } from './closed-game-rooms.js';
import { confirmDialog, dateTime, field, h, input, money, mount, openModal, pageHeader, select, table, toast }
  from '/common/js/ui.js';

function roomForm(room, settings) {
  const seats = select('seats', [[2, '၂ ဦး'], [3, '၃ ဦး'], [4, '၄ ဦး'], [5, '၅ ဦး'], [6, '၆ ဦး']],
    String(room?.seats ?? settings.seats ?? 6));
  const betMin = input('bet_min', { type: 'number', min: 0, max: settings.bet_max,
    value: String(room?.bet_min ?? settings.bet_min) });
  const betMax = input('bet_max', { type: 'number', min: 0, max: settings.bet_max,
    value: String(room?.bet_max ?? settings.bet_max) });
  const body = h('div', {},
    field('စားပွဲအမည်', input('name', { type: 'text', maxlength: 60, placeholder: 'ဥပမာ: ဘူကြီး ၁', value: room?.name ?? '' })),
    field('ထိုင်ခုံ', seats),
    field('ထိုးကြေး အနည်းဆုံး (point)', betMin),
    field('ထိုးကြေး အများဆုံး (point)', betMax, `ကစားသမား chip ရွေးရာ — ceiling ${money(settings.bet_max)}`));
  const payload = (values) => ({
    seats: Number(values.seats),
    bet_min: Number(values.bet_min),
    bet_max: Number(values.bet_max),
    ...(room ? { name: values.name.trim() } : values.name.trim() ? { name: values.name.trim() } : {}),
  });
  return { body, payload };
}

export const boogyiSettingsPage = (main) => renderBoogyi(main, true);
export default function boogyi(main) { return renderBoogyi(main, false); }

async function renderBoogyi(main, settingsOnly) {
  mount(main, pageHeader('ဘူကြီး'), h('p', {}, 'Loading…'));
  let settings;
  let rooms, closed;
  try {
    [settings, rooms, closed] = await Promise.all([
      api.get('/boogyi/settings'),
      api.get('/boogyi/rooms-admin'),
      api.get('/admin-game-rooms/boogyi/closed'),
    ]);
  } catch (e) {
    mount(main, pageHeader('ဘူကြီး'), h('p', {}, `ဖွင့်မရပါ: ${e.message}`));
    return;
  }

  const rerender = () => renderBoogyi(main, settingsOnly);

  const enabled = h('input', { type: 'checkbox', checked: settings.enabled });
  const seats = input('seats', { type: 'number', min: 2, max: 6, value: String(settings.seats) });
  const betMin = input('bet_min', { type: 'number', min: 0, value: String(settings.bet_min) });
  const betMax = input('bet_max', { type: 'number', min: 0, value: String(settings.bet_max) });
  const arrangeSeconds = input('arrange_seconds', { type: 'number', min: 10, max: 120, value: String(settings.arrange_seconds) });
  const bankerAskSeconds = input('banker_ask_seconds', { type: 'number', min: 5, max: 60, value: String(settings.banker_ask_seconds) });
  const bettingSeconds = input('betting_seconds', { type: 'number', min: 5, max: 60, value: String(settings.betting_seconds) });
  const showdownSeconds = input('showdown_seconds', { type: 'number', min: 3, max: 30, value: String(settings.showdown_seconds) });
  const feePercent = input('fee_percent', { type: 'number', min: 0, max: 100, value: String(settings.fee_percent ?? 5) });
  const suitOrPair = input('suit_or_pair_times', { type: 'number', min: 1, max: 20, value: String(settings.suit_or_pair_times ?? 2) });
  const suitedFive = input('suited_five_times', { type: 'number', min: 1, max: 20, value: String(settings.suited_five_times ?? 5) });
  const buLay = input('bu_lay_times', { type: 'number', min: 1, max: 20, value: String(settings.bu_lay_times ?? 3) });
  const boogyiTimes = input('boogyi_times', { type: 'number', min: 1, max: 20, value: String(settings.boogyi_times ?? 5) });

  const form = h('form', { class: 'card', onsubmit: async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api.put('/boogyi/settings', {
        enabled: enabled.checked,
        seats: Number(seats.value),
        bet_min: Number(betMin.value),
        bet_max: Number(betMax.value),
        arrange_seconds: Number(arrangeSeconds.value),
        banker_ask_seconds: Number(bankerAskSeconds.value),
        betting_seconds: Number(bettingSeconds.value),
        showdown_seconds: Number(showdownSeconds.value),
        fee_percent: Number(feePercent.value),
        suit_or_pair_times: Number(suitOrPair.value),
        suited_five_times: Number(suitedFive.value),
        bu_lay_times: Number(buLay.value),
        boogyi_times: Number(boogyiTimes.value),
      });
      toast('ဘူကြီး settings သိမ်းပြီး — အများသုံး စားပွဲများတွင် နောက်ပွဲမှ အသက်ဝင်မည်', 'good');
      rerender();
    } catch (e) {
      toast(`မသိမ်းနိုင်ပါ: ${e.message}`, 'bad');
      button.disabled = false;
    }
  } },
    h('h2', {}, 'ဂိမ်း Settings'),
    h('p', { class: 'muted' }, 'ပြောင်းလဲမှုသည် ကစားနေဆဲပွဲကို မထိပါ — အများသုံး စားပွဲများတွင် နောက်ပွဲမှ အသက်ဝင်မည်။'),
    field('ကစားသမားများအတွက် ဖွင့်မည်', enabled, 'ပိတ်ထားပါက user app တွင် ဘူကြီး စားပွဲများ မပေါ်ပါ'),
    field('ပုံမှန် ထိုင်ခုံ (၂–၆)', seats),
    field('ထိုးကြေး အနည်းဆုံး (point)', betMin, 'ကစားသမား chip ရွေးနိုင်သည့် အနည်းဆုံး'),
    field('ထိုးကြေး အများဆုံး (point)', betMax, 'ကစားသမား chip ရွေးနိုင်သည့် အများဆုံး'),
    field('ဖဲစီချိန် (စက္ကန့်)', arrangeSeconds),
    field('ဒိုင်မေးချိန် (စက္ကန့်)', bankerAskSeconds),
    field('လောင်းချိန် (စက္ကန့်)', bettingSeconds),
    field('ရလဒ်ပြချိန် (စက္ကန့်)', showdownSeconds),
    field('အကောက် (%)', feePercent, 'နိုင်သူထံမှသာ ကောက်မည် — admin သာ ပြင်နိုင်သည် (ပုံမှန် ၅%)'),
    h('h3', {}, 'လျော်ငွေ အဆ'),
    h('p', { class: 'muted' }, 'ပြောင်းလဲမှုသည် ပွဲအသစ်မှ စ၍ သက်ရောက်မည်။'),
    field('အပွင့်တူ အပေါ်၂ / ကပ် အဆ', suitOrPair, 'ပုံမှန် ၂ ဆ'),
    field('အပွင့်တူ အပေါ်၂+အောက်၃ အဆ', suitedFive, 'ပုံမှန် ၅ ဆ'),
    field('ဘူးလေး အဆ', buLay, 'ပုံမှန် ၃ ဆ'),
    field('ဘူကြီး အဆ', boogyiTimes, 'ပုံမှန် ၅ ဆ'),
    h('button', { type: 'submit', class: 'btn btn-primary' }, 'သိမ်းမည်'));

  if (settingsOnly) {
    mount(main, pageHeader('ဘူကြီး Settings'), form);
    return;
  }

  const openNew = () => {
    const { body, payload } = roomForm(null, settings);
    openModal({
      title: 'အများသုံး စားပွဲ ဖွင့်မည်',
      body,
      submitLabel: 'ဖွင့်မည်',
      onSubmit: async (values) => {
        await api.post('/boogyi/rooms-admin', payload(values));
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
        await api.patch(`/boogyi/rooms-admin/${room.id}`, payload(values));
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
      await api.post(`/boogyi/rooms-admin/${room.id}/close`);
      toast('စားပွဲ ပိတ်ပြီးပါပြီ', 'good');
      rerender();
    } catch (e) {
      toast(`ပိတ်မရပါ: ${e.message}`, 'bad');
    }
  };

  const columns = [
    { label: '#', render: (room) => `#${room.id}` },
    { label: 'အမည်', render: (room) => room.name ?? '—' },
    { label: 'ထိုင်ခုံ', align: 'right', render: (room) => `${room.people_count}/${room.seats}${room.bot_count ? ` (+bot ${room.bot_count})` : ''}` },
    { label: 'ထိုးကြေး', align: 'right', render: (room) => `${money(room.bet_min)}–${money(room.bet_max)}` },
    { label: 'အခြေအနေ', render: (room) => (room.playing ? 'ကစားနေသည်' : 'အလွတ်') },
    { label: 'ဖွင့်သည့်အချိန်', render: (room) => dateTime(room.created_at) },
    { label: '', render: (room) => h('div', { class: 'actions' },
      room.kind === 'public' ? h('button', { class: 'btn btn-sm', onclick: () => edit(room) }, 'ပြင်') : null,
      h('button', { class: 'btn btn-sm btn-danger', onclick: () => remove(room) }, 'ပိတ်')) },
  ];

  const houseRooms = rooms.filter((room) => room.kind === 'public');
  const playerRooms = rooms.filter((room) => room.kind !== 'public');

  mount(main,
    pageHeader('ဘူကြီး',
      'ဒိုင်နှင့်ယှဉ်သော ၅ချပ် ကစားနည်း — ထိုင်ခုံ ၂–၆ သည် real player အတွက်။ လူတစ်ဦးတည်းဆို bot ဒိုင်၊ လူနှစ်ဦး+ ဆို bot ထွက်ပြီး auto ဒိုင်ရွေးကာ အလျော်အစားလုပ်သည်။',
      h('button', { class: 'btn btn-primary', onclick: openNew }, '+ စားပွဲအသစ်')),
    form,
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', {}, 'အများသုံး စားပွဲများ')),
      table(columns, houseRooms, { empty: 'အများသုံး စားပွဲ မရှိသေးပါ — "စားပွဲအသစ်" ကို နှိပ်ပါ။' })),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', {}, 'ကစားသမား ဖွင့်ထားသော စားပွဲများ')),
      table(columns, playerRooms, { empty: 'ကစားသမား ဖွင့်ထားသော စားပွဲ မရှိပါ' })),
    closedRoomsSection('boogyi', closed, rerender));
}
