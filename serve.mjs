// Serves www/ to phones on the same Wi-Fi and pairs players who open the link: node serve.mjs [port]
// http on port, https on port+1 (self-signed cert in cert/, for browsers that force https).
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { WebSocketServer } from 'ws';

const root = path.join(import.meta.dirname, 'www');
const port = Number(process.argv[2]) || 8098;
const ips = Object.values(os.networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address);

// Makes cert/ with openssl when it is missing or does not cover this PC's current addresses.
const certDir = path.join(import.meta.dirname, 'cert');
const keyFile = path.join(certDir, 'key.pem'), certFile = path.join(certDir, 'cert.pem');
function ensureCert() {
  try { const c = new X509Certificate(fs.readFileSync(certFile)); if (ips.every((ip) => c.checkIP(ip))) return; } catch {}
  fs.mkdirSync(certDir, { recursive: true });
  const san = 'subjectAltName=' + [...ips.map((ip) => 'IP:' + ip), 'DNS:localhost'].join(',');
  const args = ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-keyout', keyFile, '-out', certFile, '-subj', '/CN=Puckflare LAN', '-addext', san];
  for (const exe of ['openssl', 'C:/Program Files/Git/usr/bin/openssl.exe']) {
    try { execFileSync(exe, args, { stdio: 'ignore' }); console.log('Made a new certificate for ' + ips.join(', ')); return; } catch {}
  }
  console.log('openssl not found: could not make a certificate (install Git for Windows).');
}
ensureCert();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const ipOf = (sock) => sock.remoteAddress?.replace('::ffff:', '');
const handler = (req, res) => {
  // Phones report their errors here (see index.html) so problems on a phone show up in this window.
  if (req.method === 'POST' && req.url === '/log') {
    let b = '';
    req.on('data', (d) => { if (b.length < 2000) b += d; });
    req.on('end', () => { console.log(`  [${ipOf(req.socket)}] ${b.slice(0, 2000)}`); res.writeHead(204).end(); });
    return;
  }
  let file;
  try { file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname)); } catch { res.writeHead(400).end(); return; }
  if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  if (file === root || file.endsWith(path.sep)) file = path.join(file, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
};
const server = http.createServer(handler);
const secure = https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, handler);
// One line per phone the first time it connects, so a phone that never shows up here is not reaching the PC at all.
const seen = new Set();
for (const [s, name] of [[server, 'http'], [secure, 'https']]) s.on('connection', (c) => {
  const k = name + ' ' + ipOf(c);
  if (!seen.has(k)) { seen.add(k); console.log('Connected: ' + k); }
});
for (const s of [server, secure]) {
  s.on('request', (req) => console.log(`  [${ipOf(req.socket)}] ${req.method} ${req.url}`));
  s.on('clientError', (e, sock) => { console.log(`  [${ipOf(sock)}] bad request: ${e.code || e.message}`); sock.destroy(); });
  s.on('tlsClientError', (e, sock) => console.log(`  [${ipOf(sock)}] https handshake failed: ${e.code || e.message}`));
}

// Matchmaking: each visitor who taps play waits; the next one is paired with them. The server only relays.
let waiting = null;
const onPlay = (ws, req) => {
  const ip = ipOf(req.socket);
  console.log(`  [${ip}] tapped play, ${waiting ? 'paired' : 'waiting'}`);
  if (waiting) {
    ws.peer = waiting; waiting.peer = ws; waiting = null;
    ws.peer.send('{"t":"paired","role":0}'); ws.send('{"t":"paired","role":1}');
  } else waiting = ws;
  ws.on('message', (d) => { if (ws.peer?.readyState === 1) ws.peer.send(d.toString()); });
  ws.on('close', () => {
    console.log(`  [${ip}] left`);
    if (waiting === ws) waiting = null;
    const p = ws.peer;
    if (p) { p.peer = null; if (p.readyState === 1) p.send('{"t":"gone"}'); p.close(); }
  });
};
new WebSocketServer({ server, path: '/play' }).on('connection', onPlay);
new WebSocketServer({ server: secure, path: '/play' }).on('connection', onPlay);
secure.listen(port + 1, '0.0.0.0');

server.listen(port, '0.0.0.0', () => {
  console.log(`Puckflare is up. Open one of these on a phone on the same Wi-Fi:`);
  for (const ip of ips) console.log(`  http://${ip}:${port}   or   https://${ip}:${port + 1}`);
  console.log('https shows a one-time "not secure" warning: tap Advanced, then proceed.');
  console.log('Ctrl+C stops it.');
});
