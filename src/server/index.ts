import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { LobbyService } from './service';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const lan = Object.entries(networkInterfaces()).flatMap(([name,net]) =>
  (net ?? []).filter(n => n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.'))
    .map(n => ({name,address:n.address})));
lan.sort((a,b) => Number(b.name === 'en0') - Number(a.name === 'en0'));
const configured = process.env.PUBLIC_ORIGIN;
const origins = [...new Set([...(configured ? [new URL(configured).origin] : []),
  ...lan.map(n => `http://${n.address}:${port}`)])];
const url = origins[0] ?? `http://localhost:${port}`;
const root = resolve('dist');
const mime: Record<string,string> = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'};
const service = new LobbyService();
const server = createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  let pathname: string;
  try { pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname); }
  catch { res.writeHead(400).end(); return; }
  if (pathname === '/api/info') {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.end(JSON.stringify({origin:url,origins,lanAvailable:origins.length > 0})); return;
  }
  if (pathname === '/api/health') { res.setHeader('Content-Type','application/json'); res.end('{"ok":true}'); return; }
  if (pathname === '/' || pathname === '/play' || pathname === '/tv') pathname = '/index.html';
  const file = resolve(root,'.' + pathname);
  if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(file);
    res.setHeader('Content-Type',mime[extname(file)] ?? 'application/octet-stream');
    res.setHeader('Cache-Control',file.endsWith('index.html') ? 'no-store' : 'public,max-age=3600');
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch { res.writeHead(404).end('Not found. Run npm run build first.'); }
});

const wss = new WebSocketServer({noServer:true, maxPayload:8192});
server.on('upgrade',(req,socket,head) => {
  const match = req.url === '/ws';
  // Reject cross-site browser connections. Non-browser test clients can omit Origin.
  let allowed = !req.headers.origin;
  try { if (req.headers.origin) allowed = new URL(req.headers.origin).host === req.headers.host; } catch {}
  if (!match || !allowed) { socket.destroy(); return; }
  wss.handleUpgrade(req,socket,head,ws => wss.emit('connection',ws,req));
});
const alive = new WeakMap<WebSocket,boolean>();
wss.on('connection',ws => {
  const id = randomUUID();
  alive.set(ws,true);
  ws.on('pong',()=>alive.set(ws,true));
  service.connect(id,msg => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); });
  ws.on('message',(buf,isBinary) => {
    if (isBinary) return;
    try { service.handle(id,JSON.parse(buf.toString())); }
    catch { ws.send(JSON.stringify({type:'ack',requestId:'',ok:false,error:{code:'BAD_REQUEST',message:'Некорректное сообщение'}})); }
  });
  ws.on('close',()=>service.disconnect(id));
  ws.on('error',()=>ws.close());
});
const tick = setInterval(()=>service.tick(),200);
const heartbeat = setInterval(()=>{
  for (const ws of wss.clients) {
    if (!alive.get(ws)) { ws.terminate(); continue; }
    alive.set(ws,false); ws.ping();
  }
}, 5000);
server.on('close',()=>{clearInterval(tick);clearInterval(heartbeat);});
server.on('error',err=>{
  console.error('Cannot start LAN server:',err.message);
  process.exitCode = 1; clearInterval(tick); clearInterval(heartbeat);
});
server.listen(port,'0.0.0.0',()=>{
  console.log(`TV: http://localhost:${port}/tv`);
  console.log('Phones:', origins.length ? origins.map(x=>x+'/play').join(' | ') : 'No LAN IPv4 detected');
  console.log('Keep this terminal open. Ctrl+C to stop.');
});
