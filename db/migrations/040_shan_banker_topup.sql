-- A banker may put more in while the turn is running.
--
-- In a room where whoever takes the chair names their own stake (a VIP public room, or a player's
-- own private room) the banker can top the bankroll up at any point in their turn, a hand in play
-- included: the points come out of their wallet and go straight onto remaining_bankroll
-- (src/services/shan-banker.js). More money behind the table only ever means a win can be paid in
-- full, so it is never against the bettors. A ရိုးရိုး public room is untouched by this — the
-- admin's figure is the figure there, the same for every banker.
--
-- topped_up records how much of the bankroll is money put in after the turn opened, and exists for
-- two reasons:
--
--   * the profit fee is charged on winnings, never on the banker's own stake, so closing the turn
--     measures the profit against initial_bankroll + topped_up (services/shan-settlement.js);
--   * the bettors' minimum bet stays what it was when they sat down — it is 10% of
--     initial_bankroll, which a top-up deliberately leaves alone.
ALTER TABLE shan_banker_turns ADD COLUMN topped_up INTEGER NOT NULL DEFAULT 0 CHECK(topped_up >= 0);

UPDATE settings SET value = 40 WHERE key = 'schema_version';
