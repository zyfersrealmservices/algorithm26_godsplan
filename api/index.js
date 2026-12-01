// api/index.js — the door Vercel uses to run FreelanceFlow online.
// Vercel sends the files in "public" by itself (fast, from servers near the visitor), and sends
// everything else here: the API, the two role pages and the photos (see vercel.json).
// The real work is the same app.js that runs on your computer.

const { handle } = require('../app');

module.exports = handle;
