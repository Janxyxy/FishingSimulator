const { Store } = require("express-session");
const { query } = require("./db");

const DAY = 24 * 60 * 60 * 1000;

function expiry(session) {
  return Date.now() + (session.cookie.originalMaxAge || DAY);
}

// Keeps sessions in the database, so a restart does not log everyone out.
class DatabaseStore extends Store {
  get(sid, done) {
    query("SELECT data FROM sessions WHERE sid = ? AND expires > ?", [sid, Date.now()])
      .then(([row]) => (row ? JSON.parse(row.data) : null))
      .then((session) => done(null, session), done);
  }

  set(sid, session, done) {
    query("REPLACE INTO sessions (sid, expires, data) VALUES (?, ?, ?)", [
      sid,
      expiry(session),
      JSON.stringify(session),
    ]).then(() => done(null), done);
  }

  // Runs on every request, so only write when it moves the expiry by a day
  touch(sid, session, done) {
    const expires = expiry(session);
    query("UPDATE sessions SET expires = ? WHERE sid = ? AND expires < ?", [expires, sid, expires - DAY])
      .then(() => done(null), done);
  }

  destroy(sid, done) {
    query("DELETE FROM sessions WHERE sid = ?", [sid]).then(() => done(null), done);
  }

  prune() {
    return query("DELETE FROM sessions WHERE expires < ?", [Date.now()]);
  }
}

module.exports = DatabaseStore;
