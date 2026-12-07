-- Who banks, room by room.
--
-- It used to be one switch for the whole system (settings.shan_bot_settings.banker_mode), so every
-- table ran the same way. It belongs to the room instead: the admin picks it when opening a public
-- room (Admin dashboard → Game Room → ကစားခန်းများ, and the admin app's screen of the same name).
--
--   rotation: အလှည့်ကျ ဒိုင် — the chair goes round the players in the room, and the house bot takes
--             it only while there are fewer than three of them (services/shan-rotation.js);
--   bot_only: Bot တစ်ဦးတည်း ဒိုင် — the house bot banks every game, however many players are in.
--
-- A room a player opened is theirs and has no bot in it at all, as banker or as the seat opposite,
-- so this says nothing about those: the one who opened it takes the chair with a stake of their own
-- (services/shan-banker.js). Existing rooms keep the behaviour they had, which is the rotation.
ALTER TABLE shan_rooms ADD COLUMN banker_mode TEXT NOT NULL DEFAULT 'rotation'
  CHECK(banker_mode IN ('rotation', 'bot_only'));

UPDATE settings SET value = 41 WHERE key = 'schema_version';
