// Only the explicitly agreed two-card blackjack combinations qualify.
export function blackjackValue(cards) {
  if (!Array.isArray(cards) || cards.length !== 2) return null;
  const ranks = cards.map((card) => card.rank);
  for (let i = 0; i < 2; i++) {
    const high = ranks[i];
    const other = ranks[1 - i];
    if (high === 'A' && (other === '7' || other === '8')) {
      return 11 + Number(other);
    }
    if (['10', 'J', 'Q', 'K'].includes(high) && (other === '8' || other === '9')) {
      return 10 + Number(other);
    }
  }
  return null;
}
