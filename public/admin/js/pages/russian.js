import { api } from '/common/js/api.js';
import { closedRoomsSection } from './closed-game-rooms.js';
import { confirmDialog, dateTime, field, h, input, money, mount, openModal, pageHeader, select, table, toast }
  from '/common/js/ui.js';

const stakeFields = [
  ['top_rate', 'အပေါ်ဖဲ နှုန်း (point)', 0, 10000000],
  ['middle_rate', 'အလယ်ဖဲ နှုန်း (point)', 0, 10000000],
  ['bottom_rate', 'အောက်ဖဲ နှုန်း (point)', 0, 10000000],
  ['top_trips_times', 'ထိပ်သုံး အဆ', 1, 100],
  ['quads_times', 'လေးချပ် အဆ', 1, 100],
  ['straight_flush_times', 'စထရိတ်ဖလပ် အဆ', 1, 100],
];
const settingFields = [
  ['seats', 'မူလ ထိုင်ခုံ', 2, 4],
  ['arrange_seconds', 'ဖဲစီချိန် (စက္ကန့်)', 30, 300],
  ['showdown_seconds', 'ရလဒ်ပြချိန် (စက္ကန့်)', 5, 120],
  ...stakeFields,
  ['rate_max', 'ကစားသမားစားပွဲ နှုန်းအများဆုံး', 0, 10000000],
  ['times_max', 'ကစားသမားစားပွဲ အဆအများဆုံး', 1, 100],
  ['fee_percent', 'အကောက် (%)', 0, 100],
];
const numberInput = (key, value, min, max) => input(key, {
  type: 'number', min, max, step: 1, required: true, value: String(value),
});

function roomForm(room, settings) {
  const source = room ?? settings;
  const body = h('div', {},
    field('စားပွဲအမည်', input('name', { type: 'text', maxlength: 60, value: room?.name ?? '' })),
    field('ထိုင်ခုံ', select('seats', [[2, '၂ ဦး'], [3, '၃ ဦး'], [4, '၄ ဦး']], String(source.seats))),
    field('ဖဲစီချိန် (စက္ကန့်)', numberInput('arrange_seconds', source.arrange_seconds ?? settings.arrange_seconds ?? 120, 30, 300),
      '၃၀–၃၀၀ — ချိန်ပြည့်လျှင် မတင်ရသေးသူကို အလိုအလျောက် စီပြီး ပွဲပိတ်မည်'),
    ...stakeFields.map(([key, label, min, max]) => field(label, numberInput(key, source[key], min, max))));
  return { body, payload: (values) => ({
    name: values.name.trim(), seats: Number(values.seats),
    arrange_seconds: Number(values.arrange_seconds),
    ...Object.fromEntries(stakeFields.map(([key]) => [key, Number(values[key])])),
  }) };
}

export const russianSettings = (main) => renderRussian(main, true);
export default function russian(main) { return renderRussian(main, false); }
async function renderRussian(main, settingsOnly) {
  const title = 'ရာရှင် (၁၃ ချပ်)';
  mount(main, pageHeader(title), h('p', {}, 'Loading…'));
  let settings, rooms, closed;
  try {
    [settings, rooms, closed] = await Promise.all([api.get('/russian/settings'), api.get('/russian/rooms-admin'), api.get('/admin-game-rooms/russian/closed')]);
  } catch (error) {
    mount(main, pageHeader(title), h('p', {}, `ဖွင့်မရပါ: ${error.message}`));
    return;
  }
  const reload = () => renderRussian(main, settingsOnly);
  const enabled = h('input', { type: 'checkbox', checked: settings.enabled });
  const wheel = select('wheel', [['low', 'A-2-3-4-5 အနိမ့်ဆုံး'], ['second_highest', 'A-2-3-4-5 ဒုတိယအမြင့်ဆုံး']], settings.wheel);
  const fields = Object.fromEntries(settingFields.map(([key, , min, max]) =>
    [key, numberInput(key, settings[key], min, max)]));
  const form = h('form', { class: 'card', onsubmit: async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api.put('/russian/settings', { enabled: enabled.checked, wheel: wheel.value,
        ...Object.fromEntries(settingFields.map(([key]) => [key, Number(fields[key].value)])) });
      toast('ရာရှင် settings သိမ်းပြီး — အများသုံး စားပွဲများတွင် နောက်ပွဲမှ အသက်ဝင်မည်', 'good');
      reload();
    } catch (error) { toast(`မသိမ်းနိုင်ပါ: ${error.message}`, 'bad'); button.disabled = false; }
  } }, h('h2', {}, 'ဂိမ်း Settings'),
  h('p', { class: 'muted' }, 'ပြောင်းလဲမှုသည် ကစားနေဆဲပွဲကို မထိပါ — အများသုံး စားပွဲများတွင် နောက်ပွဲမှ အသက်ဝင်မည်။'),
  field('ကစားသမားများအတွက် ဖွင့်မည်', enabled),
  field('ငွေရှင်းပုံ', h('span', {}, 'ပတ်လည်ရှင်း — အချင်းချင်း')), field('A-2-3-4-5 စည်းမျဉ်း', wheel),
  ...settingFields.map(([key, label]) => field(label, fields[key],
    key === 'fee_percent' ? 'အနိုင်ရသူ၏ အသားတင်နိုင်ငွေမှသာ ကောက်မည်။ House ledger ဖွင့်ထားရန် လိုသည်။'
    : key === 'arrange_seconds' ? '၃၀–၃၀၀ — အများသုံး စားပွဲများတွင် နောက်ပွဲမှ အသက်ဝင်မည်'
    : undefined)),
  h('button', { type: 'submit', class: 'btn btn-primary' }, 'သိမ်းမည်'));

  if (settingsOnly) {
    mount(main, pageHeader('ရာရှင် Settings'), form);
    return;
  }

  const editRoom = (room) => {
    const { body, payload } = roomForm(room, settings);
    openModal({ title: room ? `စားပွဲ #${room.id} ပြင်မည်` : 'အများသုံး စားပွဲ ဖွင့်မည်', body,
      submitLabel: room ? 'သိမ်းမည်' : 'ဖွင့်မည်', onSubmit: async (values) => {
        if (room) await api.patch(`/russian/rooms-admin/${room.id}`, payload(values));
        else await api.post('/russian/rooms-admin', payload(values));
        toast('စားပွဲ သိမ်းပြီးပါပြီ', 'good'); reload();
      } });
  };
  const closeRoom = async (room) => {
    if (!await confirmDialog(`စားပွဲ #${room.id} ကို ပိတ်မလား?`,
      { title: 'စားပွဲ ပိတ်မည်', confirmLabel: 'ပိတ်မည်', danger: true })) return;
    try { await api.post(`/russian/rooms-admin/${room.id}/close`); toast('စားပွဲ ပိတ်ပြီးပါပြီ', 'good'); reload(); }
    catch (error) { toast(`ပိတ်မရပါ: ${error.message}`, 'bad'); }
  };
  const columns = [
    { label: '#', render: (room) => `#${room.id}` },
    { label: 'အမည်', render: (room) => room.name ?? '—' },
    { label: 'လူ / ထိုင်ခုံ', render: (room) => `${room.people_count}/${room.seats}` },
    { label: 'အပေါ် / အလယ် / အောက်', render: (room) => [room.top_rate, room.middle_rate, room.bottom_rate].map(money).join(' / ') },
    { label: 'ဖဲစီချိန်', render: (room) => `${room.arrange_seconds ?? '—'}s` },
    { label: 'ငွေရှင်းပုံ', render: () => 'ပတ်လည်ရှင်း' },
    { label: 'အခြေအနေ', render: (room) => room.playing ? 'ကစားနေသည်' : 'အလွတ်' },
    { label: 'ဖွင့်ချိန်', render: (room) => dateTime(room.created_at) },
    { label: '', render: (room) => h('div', { class: 'actions' },
      room.kind === 'public' ? h('button', { class: 'btn btn-sm', onclick: () => editRoom(room) }, 'ပြင်') : null,
      h('button', { class: 'btn btn-sm btn-danger', onclick: () => closeRoom(room) }, 'ပိတ်')) },
  ];
  mount(main, pageHeader(title, 'ဖဲ ၁၃ ချပ်ကို အပေါ်၊ အလယ်၊ အောက် စီ၍ နှိုင်းယှဉ်ကစားသည်။',
    h('button', { class: 'btn btn-primary', onclick: () => editRoom(null) }, '+ စားပွဲအသစ်')),
  h('div', { class: 'card' }, h('h2', {}, 'အများသုံး စားပွဲများ'),
    table(columns, rooms.filter((room) => room.kind === 'public'), { empty: 'အများသုံး စားပွဲ မရှိသေးပါ။' })),
  h('div', { class: 'card' }, h('h2', {}, 'ကစားသမား ဖွင့်ထားသော စားပွဲများ'),
    table(columns, rooms.filter((room) => room.kind !== 'public'), { empty: 'ကစားသမား စားပွဲ မရှိပါ။' })),
  closedRoomsSection('russian', closed, reload));
}
