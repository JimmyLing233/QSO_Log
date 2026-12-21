'use strict';
const fs = require('fs');
const { once } = require('events');

// Windows keeps the data directory locked until the child has exited.
async function stopTestServer(server, data) {
  if (server.exitCode === null && server.signalCode === null && server.pid) {
    const exited = once(server, 'exit');
    server.kill();
    const timeout = setTimeout(() => server.kill('SIGKILL'), 10000);
    try { await exited; } finally { clearTimeout(timeout); }
  }
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
}

module.exports = { stopTestServer };
