import { api } from '/common/js/api.js';
import { closedRoomsSection } from './closed-game-rooms.js';
import { confirmDialog, field, h, input, mount, openModal, pageHeader, select, table, toast } from '/common/js/ui.js';

const suits = [['diamonds', '♦'], ['clubs', '♣'], ['hearts', '♥'], ['spades', '♠']];
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const num = (name, value, max = 10000000) => input(name, { type: 'number', min: 0, max, step: 1, required: true, value: String(value) });

export const rummySettings = (main) => render(main, true);
export default function rummyRooms(main) { return render(main, false); }

async function render(main, settingsOnly) {
  mount(main, pageHeader('ပိုကာ'), h('p', {}, 'Loading…'));
  let settings, rooms, closed;
  try { [settings, rooms, closed] = await Promise.all([api.get('/myanmar-rummy/settings'), api.get('/myanmar-rummy/rooms-admin'), api.get('/admin-game-rooms/rummy/closed')]); }
  catch (error) { mount(main, pageHeader('ပိုကာ'), h('p', {}, `ဖွင့်မရပါ: ${error.message}`)); return; }
  const reload = () => render(main, settingsOnly);
  if (settingsOnly) {
    const enabled = h('input', { type: 'checkbox', checked: settings.enabled });
    const houseFee = num('house_fee_percent', settings.house_fee_percent ?? 5, 100);
    const allowJokers = h('input', { type: 'checkbox', checked: settings.policy.loneCards.allowJokers });
    const maxGameFee = num('maxGameFee', settings.policy.maxGameFee);
    const maxLoneRate = num('maxLoneRate', settings.policy.maxLoneRate);
    const allowed = new Set(settings.policy.loneCards.allowedFaces.map((face) => `${face.suit}:${face.rank}`));
    const faceBoxes = suits.flatMap(([suit, symbol]) => ranks.map((rank) => ({ suit, rank, symbol,
      box: h('input', { type: 'checkbox', checked: allowed.has(`${suit}:${rank}`) }) })));
    const form = h('form', { class: 'card', onsubmit: async (event) => {
      event.preventDefault();
      try {
        await api.put('/myanmar-rummy/settings', {
          enabled: enabled.checked,
          house_fee_percent: Number(houseFee.value),
          policy: {
            maxGameFee: Number(maxGameFee.value), maxLoneRate: Number(maxLoneRate.value),
            loneCards: { allowJokers: allowJokers.checked, allowedFaces: faceBoxes.filter(({ box }) => box.checked).map(({ suit, rank }) => ({ suit, rank })) },
          },
        });
        toast('ပိုကာ settings သိမ်းပြီး — အကောက်သည် နောက်ပွဲမှ အသက်ဝင်မည်', 'good'); reload();
      } catch (error) { toast(`မသိမ်းနိုင်ပါ: ${error.message}`, 'bad'); }
    } }, h('h2', {}, 'ပိုကာ Settings'),
    h('p', { class: 'muted' }, 'အကောက် ပြောင်းလဲမှုသည် ကစားနေဆဲပွဲကို မထိပါ — နောက်ပွဲမှ အသက်ဝင်မည်။'),
    field('ကစားသမားများအတွက် ဖော်ပြမည်', enabled),
    field('အကောက် (%)', houseFee, 'နိုင်သူထံမှသာ ကောက်မည် — admin သာ ပြင်နိုင်သည် (ပုံမှန် ၅%)'),
    field('ဂိမ်းကြေး အများဆုံး (point)', maxGameFee), field('လုံးဖဲ တစ်လုံးနှုန်း အများဆုံး (point)', maxLoneRate),
    field('Joker ကို လုံးဖဲအဖြစ် ခွင့်ပြုမည်', allowJokers),
    h('p', {}, 'Room ဖွင့်သူ ရွေးချယ်နိုင်သည့် လုံးဖဲများ'),
    h('div', { style: 'display:flex;flex-wrap:wrap;gap:10px' }, ...faceBoxes.map(({ box, rank, symbol }) =>
      h('label', { style: 'min-width:58px' }, box, ` ${rank}${symbol}`))),
    h('p', {}, 'လက်ရှိတွင် ငွေသုံးကစားခြင်းကို သီးခြား wallet gate ဖြင့် ပိတ်ထားသည်။'),
    h('button', { type: 'submit', class: 'btn btn-primary' }, 'သိမ်းမည်'));
    mount(main, pageHeader('ပိုကာ Settings'), form); return;
  }
  const openRoom = () => {
    const faces = settings.policy.loneCards.allowedFaces;
    const faceBoxes = faces.map((face) => ({ face, box: h('input', { type: 'checkbox', checked: true }) }));
    const roomJokers = h('input', { type: 'checkbox', checked: settings.policy.loneCards.allowJokers,
      disabled: !settings.policy.loneCards.allowJokers });
    const allJokers = h('input', { type: 'checkbox', checked: false });
    const wrongContinues = h('input', { type: 'checkbox', checked: true });
    const body = h('div', {},
      field('စားပွဲအမည်', input('name', { required: true, maxlength: 60 })),
      field('ကစားအိမ်', select('seats', [[3, '၃ ဦး'], [4, '၄ ဦး'], [5, '၅ ဦး'], [6, '၆ ဦး']], '4'),
        'အများသုံး စားပွဲတွင် အနည်းဆုံး ၄ ဦးအထိ အလိုအလျောက် တိုးနိုင်သည်'),
      field('ဂိမ်းကြေး', num('gameFee', 0, settings.policy.maxGameFee)),
      field('လုံးဖဲ တစ်လုံးနှုန်း', num('loneRate', 0, settings.policy.maxLoneRate)),
      field('တစ်အုပ်တွင် Joker အများဆုံး', select('maxJokersPerMeld', [0, 1, 2, 3, 4].map((n) => [n, String(n)]), '1')),
      field('Pure sequence အရေအတွက်', select('minPureRuns', [[1, '၁ ခု'], [2, '၂ ခု']], '1')),
      field('Joker သာပါသော အုပ်ကိုခွင့်ပြုသည်', allJokers),
      field('မှားပိတ်သူချန်ပြီး ဆက်ကစား', wrongContinues),
      h('p', {}, 'Pure sequence မဖြစ်မနေ လိုအပ်သည်။ အောက်အိမ်စားဖဲနှင့် နံပါတ်တူဖဲများကို စည်းကမ်းအတိုင်း စစ်ဆေးပါမည်။'), field('Joker လုံးဖဲ', roomJokers),
      h('p', {}, 'ဤစားပွဲတွင် သုံးမည့် လုံးဖဲများ'),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:10px' }, ...faceBoxes.map(({ box, face }) =>
        h('label', {}, box, ` ${face.rank}${suits.find(([suit]) => suit === face.suit)?.[1] ?? ''}`))));
    openModal({ title: 'ပိုကာ စားပွဲဖွင့်မည်', body, submitLabel: 'ဖွင့်မည်', onSubmit: async (v) => {
      await api.post('/myanmar-rummy/rooms-admin', { name: v.name.trim(), seats: Number(v.seats), settings: {
        gameFee: Number(v.gameFee), loneRate: Number(v.loneRate),
        loneCards: { faces: faceBoxes.filter(({ box }) => box.checked).map(({ face }) => face), includeJokers: roomJokers.checked },
        requirePure: true, allowAllJokers: allJokers.checked,
        maxJokersPerMeld: Number(v.maxJokersPerMeld), minPureRuns: Number(v.minPureRuns),
        wrongShowContinues: wrongContinues.checked, allowDiscardDrawn: true,
      } });
      toast('စားပွဲဖွင့်ပြီးပါပြီ', 'good'); reload();
    } });
  };
  const close = async (room) => {
    if (!await confirmDialog(`စားပွဲ #${room.id} ကို ပိတ်မလား?`, { title: 'စားပွဲပိတ်မည်', danger: true })) return;
    try { await api.post(`/myanmar-rummy/rooms-admin/${room.id}/close`); toast('စားပွဲပိတ်ပြီးပါပြီ', 'good'); reload(); }
    catch (error) { toast(error.message, 'bad'); }
  };
  const columns = [
    { label: '#', render: (room) => `#${room.id}` }, { label: 'အမည်', render: (room) => room.name },
    { label: 'ကစားသူ', render: (room) => `${room.player_count}/${room.seats}` },
    { label: 'ဂိမ်းကြေး', render: (room) => room.settings.gameFee },
    { label: 'လုံးဖဲနှုန်း', render: (room) => room.settings.loneRate },
    { label: 'အခြေအနေ', render: (room) => room.playing ? 'ကစားနေသည်' : 'စောင့်ဆိုင်းနေသည်' },
    { label: '', render: (room) => h('button', { class: 'btn btn-sm btn-danger', onclick: () => close(room) }, 'ပိတ်') },
  ];
  mount(main, pageHeader('ပိုကာ စားပွဲများ', '', h('button', { class: 'btn btn-primary', onclick: openRoom }, '+ စားပွဲအသစ်')),
    h('div', { class: 'card' }, h('h2', {}, 'အများသုံး စားပွဲများ'), table(columns, rooms.filter((r) => r.kind === 'public'), { empty: 'စားပွဲ မရှိသေးပါ။' })),
    h('div', { class: 'card' }, h('h2', {}, 'ကစားသမား စားပွဲများ'), table(columns, rooms.filter((r) => r.kind === 'private'), { empty: 'စားပွဲ မရှိသေးပါ။' })),
    closedRoomsSection('rummy', closed, reload));
}
