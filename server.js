// server.js — runs FreelanceFlow on your own computer:   node server.js   (or npm start)
// The real work is in app.js. Online, Vercel runs the same app.js through api/index.js.

const http = require('node:http');
const { handle } = require('./app');
const { ready, db } = require('./db');

const PORT = process.env.PORT || 3000;
const server = http.createServer(handle);

// Slow or broken connections are closed, so they cannot pile up.
server.headersTimeout = 15 * 1000;
server.requestTimeout = 60 * 1000;
server.keepAliveTimeout = 5 * 1000;
server.on('clientError', (err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  else socket.destroy();
});

ready().then(async () => {
  server.listen(PORT, () => console.log(`FreelanceFlow is running at http://localhost:${PORT} (database: ${db.kind})`));
}).catch((err) => {
  // A bad staff password or a database that cannot be reached: say so and stop.
  console.error(err.stopServer ? `${err.message} The server did not start.` : err);
  process.exit(1);
});
