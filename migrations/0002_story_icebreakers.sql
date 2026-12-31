-- Story mention auto-reply text (empty = off) and inbox starters (up to 4 question/answer pairs as JSON).
ALTER TABLE accounts ADD COLUMN mention_reply TEXT;
ALTER TABLE accounts ADD COLUMN ice_breakers TEXT;
