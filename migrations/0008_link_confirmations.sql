-- LINE linking finishes back inside LINE. After Google sign-in the browser gets a one-time token; the LINE account that
-- started the sign-in must bring it back. Only the SHA-256 of the token is stored; rows live 10 minutes.
CREATE TABLE link_confirmations (
  token_hash   TEXT PRIMARY KEY,
  member_id    INTEGER NOT NULL REFERENCES members (id),
  line_user_id TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX link_confirmations_expiry ON link_confirmations (expires_at);
