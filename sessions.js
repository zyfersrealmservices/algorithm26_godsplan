// sessions.js — logins and rate-limit counters, kept in the database.
// Online there can be several copies of the server at the same time, and each copy may be
// stopped at any moment. So "who is logged in" and "how many wrong passwords" must not live in
// one copy's memory: they live in the database, where every copy sees the same thing.

const crypto = require('node:crypto');
const { db } = require('./db');
const { HttpError, SESSION_MAX, SESSION_IDLE, passwordStamp, sessionKey, sessionCookie } = require('./security');

// The session of this request, or null. "seen" is updated at most once a minute, to save work.
async function findSession(req) {
  const key = sessionKey(req);
  if (!key) return null;
  const s = await db.get('SELECT user_id AS userId, stamp, created, seen FROM sessions WHERE id = ?', key);
  if (!s) return null;
  const now = Date.now();
  if (now - s.created > SESSION_MAX || now - s.seen > SESSION_IDLE) { await db.run('DELETE FROM sessions WHERE id = ?', key); return null; }
  if (now - s.seen > 60 * 1000) await db.run('UPDATE sessions SET seen = ? WHERE id = ?', now, key);
  return s;
}

// Starts a new login and returns the cookie for the browser. The old login of this browser ends.
async function createSession(req, userId, passwordHash) {
  const now = Date.now();
  const token = crypto.randomBytes(32).toString('hex');
  const old = sessionKey(req);
  await db.batch([
    ['DELETE FROM sessions WHERE id = ? OR created < ? OR seen < ?', old, now - SESSION_MAX, now - SESSION_IDLE], // also tidies old ones
    ['INSERT INTO sessions (id, user_id, stamp, created, seen) VALUES (?, ?, ?, ?, ?)', sessionKey({ headers: { cookie: `ff_session=${token}` } }), userId, passwordStamp(passwordHash), now, now],
  ]);
  return sessionCookie(req, token);
}

async function endSession(req) { const key = sessionKey(req); if (key) await db.run('DELETE FROM sessions WHERE id = ?', key); }

// A rate limit that every copy of the server shares, e.g. "8 logins in 15 minutes".
// One SQL statement counts and checks at once, so many requests at the same moment cannot slip through.
async function sharedLimit(key, max, windowMs, message = 'Too many requests. Please wait a moment and try again.') {
  const now = Date.now();
  const row = await db.get(`
    INSERT INTO limits (key, count, reset_at) VALUES (?, 1, ?)
    ON CONFLICT (key) DO UPDATE SET
      count    = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END,
      reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END
    RETURNING count, reset_at`, key, now + windowMs, now, now, now + windowMs);
  if (row.count > max) throw new HttpError(429, message, { 'Retry-After': Math.max(1, Math.ceil((row.reset_at - now) / 1000)) });
}
// Gives one try back (used after a correct password, so only wrong ones count).
async function sharedGiveBack(key) { await db.run('UPDATE limits SET count = count - 1 WHERE key = ? AND count > 0', key); }

module.exports = { findSession, createSession, endSession, sharedLimit, sharedGiveBack };
