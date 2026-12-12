import { api } from '/common/js/api.js';
import { h, table, toast, confirmDialog, dateTime } from '/common/js/ui.js';

export function closedRoomsSection(game, rooms, reload) {
  const remove = async room => {
    if (!await confirmDialog(`ပိတ်ထားသော room #${room.id} ကို စာရင်းမှ ဖျက်မလား? ငွေနှင့် ပွဲမှတ်တမ်းများ ဆက်သိမ်းထားမည်။`,
      { title: 'Room စာရင်းမှဖျက်မည်', confirmLabel: 'ဖျက်မည်', danger: true })) return;
    try { await api.del(`/admin-game-rooms/${game}/${room.id}`); toast('Room စာရင်းမှ ဖျက်ပြီးပါပြီ', 'good'); await reload(); }
    catch (error) { toast(error.message, 'bad'); }
  };
  return h('div', { class: 'card' }, h('h2', {}, 'ပိတ်ပြီး room များ'), table([
    { label: '#', render: room => `#${room.id}` },
    { label: 'အမည်', render: room => room.name ?? '—' },
    { label: 'အမျိုးအစား', render: room => room.kind === 'public' ? 'အများသုံး' : 'Player room' },
    { label: 'ဖွင့်ချိန်', render: room => dateTime(room.created_at) },
    { label: '', render: room => h('button', { class: 'btn btn-sm btn-danger', onclick: () => remove(room) }, 'ဖျက်') },
  ], rooms, { empty: 'ပိတ်ပြီး room မရှိပါ။' }));
}
