import { h } from '/common/js/ui.js';

// Shared by the two ရှမ်းကိုးမီး pages — Game Room (the switch, room rent and the house wallet) and
// Settings (the bot's own numbers and who may sell point cards): cards in a grid that reflows.
export const shanStyles = () => h('style', {}, `.shan-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:20px;max-width:1100px}.shan-card{padding:20px;background:var(--color-surface,#fff);border:1px solid #ddd;border-radius:12px}.shan-field{display:flex;flex-direction:column;gap:6px;margin:12px 0}.shan-field input:not([type=checkbox]),.shan-field select{width:100%;padding:8px}.shan-draws,.shan-actions{display:flex;flex-wrap:wrap;gap:12px}.shan-entry{padding:10px 0;border-bottom:1px solid #ddd}.shan-entry span{display:block;font-size:12px}.shan-card [hidden]{display:none}`);

export const shanNumber = (value, min, max) => h('input', { type: 'number', required: true, min, max, step: 1, value });
export const shanField = (label, input) => h('label', { class: 'shan-field' }, h('span', {}, label), input);
