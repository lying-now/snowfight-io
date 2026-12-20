// Snowfight.io 서버 (1단계) — 서버가 모든 판정을 맡는 서버 권위형
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const { performance } = require('perf_hooks'); // 구버전 Node에서도 동작하도록
const PORT = process.env.PORT || 3000;
const W = 30, H = 30, MAXP = 50, MINPOP = 8, TICK = 40, SEND = 2, SPD = 2.5, BSPD = 7, R = 0.34, BELT = 2;
const PUB = path.join(__dirname, 'public');
const DV = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // 위, 오른쪽, 아래, 왼쪽
const COLORS = ['#e53935', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#00acc1', '#ec407a', '#7cb342'];
const BOTN = ['Jingle', 'Frosty', 'Mochi', 'Pixel', 'Snowy', 'Coco', 'Rudy', 'Minty', 'Cookie', 'Nori', 'Bell', 'Ginger'];
const BAD = /fuck|shit|bitch|씨발|시발|병신|개새/i;
const ri = n => Math.floor(Math.random() * n), r2 = v => Math.round(v * 100) / 100;
let nid = 1;

const srv = http.createServer((q, r) => {
  try {
    let f = decodeURIComponent(q.url.split('?')[0]); if (f === '/') f = '/index.html';
    const p = path.join(PUB, path.normalize(f));
    if (!p.startsWith(PUB)) { r.writeHead(403); return r.end(); }
    fs.readFile(p, (e, d) => {
      if (e) { r.writeHead(404); return r.end('404'); }
      r.writeHead(200, { 'Content-Type': p.endsWith('.html') ? 'text/html;charset=utf-8' : 'application/octet-stream' });
      r.end(d);
    });
  } catch { r.writeHead(400); r.end(); }
});

// 맵: 0 바닥, 1 선물, 2 사탕, 3 나무(테두리 포함). 짧은 벽(줄)을 많이 세워 미로처럼 만들고, 가장 큰 열린 구역만 남긴 뒤 바닥 기믹을 깔아줌.
// 바닥(fl): 1 얼음판, 2~5 컨베이어(위·오른쪽·아래·왼쪽), 6·7 순간이동 패드(쌍)
function genMap(tries = 0) {
  const t = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x === 0 || y === 0 || x === W - 1 || y === H - 1) t[y * W + x] = 3;
  for (let i = 0, n = Math.floor(W * H / 11.5); i < n; i++) {
    const k = 1 + ri(3), len = 2 + ri(4), hor = Math.random() < .5, x = 1 + ri(W - 2), y = 1 + ri(H - 2);
    for (let j = 0; j < len; j++) { const cx = hor ? x + j : x, cy = hor ? y : y + j; if (cx > 0 && cy > 0 && cx < W - 1 && cy < H - 1) t[cy * W + cx] = k; }
  }
  for (let i = 0, n = Math.floor(W * H * .03); i < n; i++) t[(1 + ri(H - 2)) * W + 1 + ri(W - 2)] = 1 + ri(3);
  const comp = new Uint8Array(W * H); let best = [];
  for (let s = 0; s < W * H; s++) {
    if (t[s] || comp[s]) continue;
    const st = [s], cells = []; comp[s] = 1;
    while (st.length) { const c = st.pop(); cells.push(c); for (const n of [c - 1, c + 1, c - W, c + W]) if (n >= 0 && n < W * H && !t[n] && !comp[n]) { comp[n] = 1; st.push(n); } }
    if (cells.length > best.length) best = cells;
  }
  const ok = new Uint8Array(W * H); for (const c of best) ok[c] = 1;
  for (let i = 0; i < W * H; i++) if (!t[i] && !ok[i]) t[i] = 1; // 떨어진 작은 구석은 선물로 메움
  let bl = 0; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (t[y * W + x]) bl++;
  const fr = bl / ((W - 2) * (H - 2)); if ((fr < .32 || fr > .4) && tries < 40) return genMap(tries + 1); // 장애물 비율이 너무 들쭉날쭉하면 다시 만듦
  const fl = new Uint8Array(W * H), tp = {};
  const put = (x, y, v) => { const c = y * W + x; if (x > 0 && y > 0 && x < W - 1 && y < H - 1 && ok[c] && !fl[c]) { fl[c] = v; return true; } return false; };
  for (let i = 0; i < 5; i++) { const w = 2 + ri(3), h = 2 + ri(2), x = 1 + ri(W - 2), y = 1 + ri(H - 2); for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) put(x + a, y + b, 1); }
  for (let i = 0; i < 5; i++) { const d = ri(4), len = 3 + ri(3); let x = 1 + ri(W - 2), y = 1 + ri(H - 2); for (let j = 0; j < len; j++) { put(x, y, 2 + d); x += DV[d][0]; y += DV[d][1]; } }
  for (let k = 0; k < 2; k++) {
    for (let tries = 0; tries < 300; tries++) {
      const a = best[ri(best.length)], b = best[ri(best.length)];
      if (fl[a] || fl[b] || Math.hypot(a % W - b % W, (a / W | 0) - (b / W | 0)) < 10) continue;
      fl[a] = fl[b] = 6 + k; tp[a] = b; tp[b] = a; break;
    }
  }
  return { t, spawn: best, fl, tp };
}

const priv = new Map(); // 비공개 방 (방 코드 → 방)
const mk = (name, bot) => ({ id: nid++, name, bot, ws: null, color: COLORS[ri(8)], hat: ri(4), x: 0, y: 0, dir: 2, d: -1, score: 0, inv: 0, bs: [], fx: [0, 0, 0, 0, 0, 0, 0], vx: 0, vy: 0, tpc: 0, ch: 0, fire: false, ai: { t: 0 } });

class Room {
  constructor(pv) {
    const m = genMap(); this.t = m.t; this.fl = m.fl; this.tp = m.tp; this.spawn = m.spawn; this.priv = !!pv; this.code = '';
    if (pv) { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; do { this.code = Array.from({ length: 5 }, () => A[ri(A.length)]).join(''); } while (priv.has(this.code)); } this.ps = new Map(); this.n = 0; this.ev = []; this.items = []; this.it = 3; this.iid = 1; this.state = 'play'; this.overT = 0; this.target = 0; this.overMsg = null;
    this.lt = performance.now();
    this.iv = setInterval(() => { const n = performance.now(), d = Math.min(.05, (n - this.lt) / 1000); this.lt = n; this.step(d); }, 1000 / TICK); // 실제 흐른 시간으로 계산해 서버가 느려도 속도가 어긋나지 않게
  }
  humans() { let n = 0; for (const p of this.ps.values()) if (!p.bot) n++; return n; }
  solid(x, y) { return x < 0 || y < 0 || x >= W || y >= H || this.t[(y | 0) * W + (x | 0)] !== 0; }
  free(x, y, r) { return !(this.solid(x - r, y - r) || this.solid(x + r, y - r) || this.solid(x - r, y + r) || this.solid(x + r, y + r)); }
  spawnP(p) { const c = this.spawn[ri(this.spawn.length)]; p.x = c % W + .5; p.y = ((c / W) | 0) + .5; p.inv = 2.5; p.bs = []; p.vx = p.vy = 0; p.tpc = 0; p.fx.fill(0); p.fire = false; p.ch = 0; }
  add(p) { this.ps.set(p.id, p); this.spawnP(p); this.balance(); }
  del(id) { this.ps.delete(id); if (this.humans()) this.balance(); }
  balance() { // 사람+봇 합쳐 MINPOP명 유지, 사람이 늘면 봇이 빠짐
    const hu = this.humans(), need = this.priv || hu >= MAXP ? 0 : Math.max(0, MINPOP - hu); // 비공개 방은 봇 없음
    const bots = [...this.ps.values()].filter(p => p.bot);
    while (bots.length > need) this.ps.delete(bots.pop().id);
    while (bots.length < need) { const b = mk(BOTN[ri(BOTN.length)] + ri(100), true); this.ps.set(b.id, b); this.spawnP(b); bots.push(b); }
    this.bcast({ t: 'r', p: [...this.ps.values()].map(p => [p.id, p.name, p.color, p.bot ? 1 : 0, p.hat]) });
  }
  bcast(o) { const s = JSON.stringify(o); for (const p of this.ps.values()) if (p.ws && p.ws.readyState === 1) p.ws.send(s); }
  goal() { return Math.max(3, this.target || this.ps.size * 3); } // 목표 점수: 직접 정했으면 그 값, 아니면 현재 방 인원 × 3
  endGame(w) { // 목표 달성 → 게임 종료, 12초 동안 스코어보드를 보여주고 새 게임 시작
    this.state = 'over'; this.overT = 12;
    const rows = [...this.ps.values()].sort((a, b) => b.score - a.score || a.id - b.id).map(p => [p.id, p.name, p.score, p.bot ? 1 : 0, p.color, p.hat]);
    this.overMsg = { t: 'over', w: w.id, goal: this.goal(), rows, secs: 12 }; this.bcast(this.overMsg);
  }
  resetGame() {
    this.state = 'play'; this.overMsg = null; this.items = []; this.it = 3;
    for (const p of this.ps.values()) { p.score = 0; p.d = -1; this.spawnP(p); }
    this.bcast({ t: 'new' });
  }
  snap() {
    const P = [], B = [];
    for (const p of this.ps.values()) {
      P.push([p.id, r2(p.x), r2(p.y), p.dir, p.inv > 0 ? 1 : 0, p.score, p.fx.reduce((m, v, i) => m | (v > 0 ? 1 << i : 0), 0)]);
      for (const b of p.bs) B.push([r2(b.x), r2(b.y), p.id, b.dir, b.big ? 1 : 0]);
    }
    this.bcast({ t: 's', p: P, b: B, i: this.items.map(i => [i.id, i.x, i.y, i.k]), e: this.ev, g: this.goal() }); this.ev = [];
  }
  max(p) { return p.fx[3] > 0 ? 2 : 1; }
  release(p) { // 짧게 누르면 3칸, 최대 충전(1.5초)이면 8칸 (+사거리 아이템 3칸)
    if (p.bs.length >= this.max(p)) { p.fire = false; return; } const c = p.ch;
    p.bs.push({ x: p.x, y: p.y, dir: p.dir, left: (c < .25 ? 3 : 3 + Math.min(c, 1.5) / 1.5 * 5) + (p.fx[1] > 0 ? 3 : 0), big: p.fx[4] > 0 });
    p.ch = 0; p.fire = false;
  }
  kill(k, v) {
    if (v.fx[2] > 0) { v.fx[2] = 0; this.ev.push(['blk', r2(v.x), r2(v.y), v.id]); return; } // 방탄조끼가 한 번 막아줌
    const s = Math.floor(v.score * (k.fx[6] > 0 ? .5 : .3)); k.score += 1 + s; v.score -= s; // 처치 +1, 상대 점수의 30%(장갑이면 50%) 강탈
    this.ev.push(['hit', r2(v.x), r2(v.y), v.id]); this.spawnP(v);
    if (k.score >= this.goal()) this.endGame(k);
  }
  clear(p, q, vert) { // 둘 사이에 장애물이 없는지
    const n = Math.ceil(vert ? Math.abs(q.y - p.y) : Math.abs(q.x - p.x)) * 2;
    for (let i = 1; i < n; i++) { const k = i / n; if (this.solid(p.x + (q.x - p.x) * k, p.y + (q.y - p.y) * k)) return false; }
    return true;
  }
  ai(p, dt) {
    const a = p.ai; a.t -= dt; if (a.t > 0) return; a.t = .25 + Math.random() * .4;
    const stuck = p.d >= 0 && a.px !== undefined && Math.hypot(p.x - a.px, p.y - a.py) < .15; a.px = p.x; a.py = p.y;
    let q = null, bd = 1e9;
    for (const o of this.ps.values()) { if (o === p) continue; const d = (o.x - p.x) ** 2 + (o.y - p.y) ** 2; if (d < bd) { bd = d; q = o; } }
    p.d = -1; if (!q || stuck || Math.random() < .2) { p.d = ri(4); return; }
    const dx = q.x - p.x, dy = q.y - p.y, ax = Math.abs(dx), ay = Math.abs(dy);
    if ((ax < .7 && ay <= 8) || (ay < .7 && ax <= 8)) {
      const vert = ax < .7, dist = vert ? ay : ax;
      if (this.clear(p, q, vert)) { // 일직선이고 막힘이 없으면 멈춰서 사격 (일부러 가끔 놓침)
        p.dir = vert ? (dy < 0 ? 0 : 2) : (dx < 0 ? 3 : 1);
        if (p.bs.length < this.max(p) && Math.random() < .6) { p.ch = dist > 3 ? Math.min(1.5, (dist - 3) / 5 * 1.5) : 0; this.release(p); }
        return;
      }
    }
    p.d = ax < ay ? (dx < 0 ? 3 : 1) : (dy < 0 ? 0 : 2); // 줄 맞추기
  }
  step(dt) {
    if (this.state === 'over') { this.overT -= dt; if (this.overT <= 0) this.resetGame(); else if (++this.n % SEND === 0) this.snap(); return; } // 종료 화면 동안은 게임이 멈춤
    for (const p of this.ps.values()) {
      if (p.bot) this.ai(p, dt);
      if (p.inv > 0) p.inv -= dt;
      for (let i = 0; i < 7; i++) if (p.fx[i] > 0) p.fx[i] -= dt;
      if (p.fire) p.ch = Math.min(1.5, p.ch + dt);
      const sp = SPD * (p.fx[0] > 0 ? 1.6 : 1), cell = (p.y | 0) * W + (p.x | 0), f = this.fl[cell];
      let wx = 0, wy = 0; if (p.d >= 0) { p.dir = p.d; wx = DV[p.d][0] * sp; wy = DV[p.d][1] * sp; }
      if (f === 1) { const k = Math.min(1, dt * 1.6); p.vx += (wx - p.vx) * k; p.vy += (wy - p.vy) * k; } // 얼음판: 천천히 가속·감속(미끄러짐)
      else { p.vx = wx; p.vy = wy; }
      let ux = p.vx, uy = p.vy; if (f >= 2 && f <= 5) { ux += DV[f - 2][0] * BELT; uy += DV[f - 2][1] * BELT; } // 컨베이어: 화살표 방향으로 밀림
      if (this.free(p.x + ux * dt, p.y, R)) p.x += ux * dt; else p.vx = 0;
      if (this.free(p.x, p.y + uy * dt, R)) p.y += uy * dt; else p.vy = 0;
      if (p.d >= 0 && f !== 1) { // 입력 방향이 막히면 칸 중앙 쪽으로 살짝 밀어줌 (좁은 통로 진입용)
        const v = DV[p.d], s = sp * dt;
        if (!this.free(p.x + v[0] * s, p.y + v[1] * s, R)) {
          const cx = (p.x | 0) + .5, cy = (p.y | 0) + .5; let ax = p.x, ay = p.y;
          if (v[0]) ay += Math.sign(cy - p.y) * Math.min(Math.abs(cy - p.y), s); else ax += Math.sign(cx - p.x) * Math.min(Math.abs(cx - p.x), s);
          if (this.free(ax, ay, R)) { p.x = ax; p.y = ay; }
        }
      }
      if (p.tpc > 0) p.tpc -= dt;
      else if (f >= 6) { // 순간이동 패드: 짝 패드로 이동 (1.2초 동안은 다시 안 걸림)
        const d = this.tp[cell];
        if (d !== undefined) { this.ev.push(['tp', r2(p.x), r2(p.y), p.id]); p.x = d % W + .5; p.y = ((d / W) | 0) + .5; p.vx = p.vy = 0; p.tpc = 1.2; this.ev.push(['tp', r2(p.x), r2(p.y), p.id]); }
      }
      for (let j = this.items.length - 1; j >= 0; j--) { // 아이템 획득 (효과 15초)
        const it = this.items[j];
        if ((it.x - p.x) ** 2 + (it.y - p.y) ** 2 < .36) { p.fx[it.k] = 15; this.items.splice(j, 1); this.ev.push(['get', r2(it.x), r2(it.y), p.id, it.k]); }
      }
    }
    this.it -= dt; // 10~15초마다 아이템 생성, 맵에는 최대 6개
    if (this.it <= 0) {
      this.it = 10 + Math.random() * 5;
      if (this.items.length < 6) { const c = this.spawn[ri(this.spawn.length)]; this.items.push({ id: this.iid++, x: c % W + .5, y: ((c / W) | 0) + .5, k: ri(7) }); }
    }
    for (const p of this.ps.values()) {
      for (let i = p.bs.length - 1; i >= 0; i--) {
        const b = p.bs[i], s = BSPD * dt, v = DV[b.dir]; b.x += v[0] * s; b.y += v[1] * s; b.left -= s;
        if (this.solid(b.x, b.y) || b.left <= 0) { p.bs.splice(i, 1); continue; }
        const hr = b.big ? .42 : .16;
        for (const q of this.ps.values()) {
          if (q === p || q.inv > 0) continue;
          if ((q.x - b.x) ** 2 + (q.y - b.y) ** 2 < hr) { this.kill(p, q); p.bs.splice(i, 1); break; }
        }
      }
    }
    if (++this.n % SEND === 0) this.snap();
  }
}

const rooms = new Set();
const wss = new WebSocketServer({ server: srv, maxPayload: 1024 });
wss.on('connection', ws => {
  let me = null, room = null;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'p') { ws.send(JSON.stringify({ t: 'q', c: m.c })); return; } // 지연시간 측정용
    if (m.t === 'join' && !me) {
      let name = String(m.name || '').replace(/[<>&]/g, '').trim().slice(0, 12) || 'Guest';
      if (BAD.test(name)) name = '***';
      me = mk(name, false); me.ws = ws;
      me.color = COLORS[Number.isInteger(m.c) && m.c >= 0 && m.c < 8 ? m.c : ri(8)]; me.hat = Number.isInteger(m.h) && m.h >= 0 && m.h < 4 ? m.h : 0;
      const code = String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
      if (m.mode === 'create') { room = new Room(true); priv.set(room.code, room); room.target = Math.max(0, Math.min(200, parseInt(m.goal) || 0)); }
      else if (m.mode === 'join' && code) {
        const r = priv.get(code);
        if (!r || r.humans() >= MAXP) { me = null; return ws.send(JSON.stringify({ t: 'err', m: r ? '방이 가득 찼어요.' : '방 코드를 찾을 수 없어요.' })); }
        room = r;
      } else { room = [...rooms].find(r => r.humans() < MAXP); if (!room) { room = new Room(false); rooms.add(room); } }
      ws.send(JSON.stringify({ t: 'w', id: me.id, w: W, h: H, m: Array.from(room.t).join(''), f: Array.from(room.fl).join(''), k: room.code }));
      room.add(me); if (room.overMsg) ws.send(JSON.stringify(room.overMsg));
    } else if (me && m.t === 'in') {
      me.d = [0, 1, 2, 3].includes(m.d) ? m.d : -1;
    } else if (me && m.t === 'f') {
      if (m.v === 1) { if (me.bs.length < room.max(me) && !me.fire) { me.fire = true; me.ch = 0; } }
      else if (me.fire) room.release(me);
    }
  });
  ws.on('close', () => {
    if (!room || !me) return;
    room.del(me.id);
    if (!room.humans()) { clearInterval(room.iv); rooms.delete(room); if (room.code) priv.delete(room.code); } // 모두 나가면 방 삭제 → 다음 첫 입장 때 새 맵
  });
});
srv.listen(PORT, () => console.log('Snowfight.io → http://localhost:' + PORT));
