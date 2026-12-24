// Snowfight.io 서버 (1단계) — 서버가 모든 판정을 맡는 서버 권위형
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const { performance } = require('perf_hooks'); // 구버전 Node에서도 동작하도록
const PORT = process.env.PORT || 3000;
const W = 30, H = 30, MAXP = 50, MINPOP = 16, TICK = 40, SEND = 2, SPD = 2.5, BSPD = 7, R = 0.34, BELT = 2, RANGE = 3;
const VERSION = '2026-12-23.1'; // 화면(index.html)과 서버가 같은 버전인지 확인하는 용도. 고칠 때 index.html의 CLIENT_VERSION과 함께 바꿈
const PUB = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.mp3': 'audio/mpeg' };
const DV = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // 위, 오른쪽, 아래, 왼쪽
const COLORS = ['#e53935', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#00acc1', '#ec407a', '#7cb342'];
const BOTN = ['Jingle', 'Frosty', 'Mochi', 'Pixel', 'Snowy', 'Coco', 'Rudy', 'Minty', 'Cookie', 'Nori', 'Bell', 'Ginger'];
// 봇은 귀여운 빌런들: 0 쿠키맨 · 1 심술 눈사람 · 2 초록 털뭉치 · 3 호두까기 병정 · 4 캔디 도깨비 · 5 숯덩이 요정
const VN = [['쿠키맨', '바삭이', '진저맨'], ['심술눈사람', '눈덩이왕', '꽁꽁이'], ['털뭉치', '초록괴물', '보송악당'], ['호두병정', '철컥이', '수염대장'], ['캔디도깨비', '줄무늬악당', '달콤이'], ['숯덩이', '까망이', '잿더미']];
const BAD = /fuck|shit|bitch|씨발|시발|병신|개새/i;
const ri = n => Math.floor(Math.random() * n), r2 = v => Math.round(v * 100) / 100;
let nid = 1;

// 바라보는(=발사) 방향은 4방향만: 입력이 대각선이면 더 큰 쪽 축으로, 거의 같으면 지금 방향을 유지
const HP = Math.PI / 2;
function face(ix, iy, cur) {
  const ax = Math.abs(ix), ay = Math.abs(iy), near = a => Math.abs(cur - a) < .05;
  if (ax > ay * 1.15) return ix > 0 ? 0 : Math.PI;
  if (ay > ax * 1.15) return iy > 0 ? HP : -HP;
  if (near(0) && ix > 0) return 0; if (near(Math.PI) && ix < 0) return Math.PI; if (near(HP) && iy > 0) return HP; if (near(-HP) && iy < 0) return -HP;
  return ix > 0 ? 0 : Math.PI;
}
// 이동: 대각선 입력에서 한쪽이 막히면, 막히지 않은 방향을 '그 방향만 누른 것처럼' 같은 속도로 미끄러짐 (모서리에서 느려지지 않게)
function moveStep(p, ux, uy, dt, fr) {
  const tot = Math.hypot(ux, uy); if (tot < 1e-6) return;
  const nx = p.x + ux * dt, ny = p.y + uy * dt;
  if (fr(nx, ny)) { p.x = nx; p.y = ny; return; }
  const mx = ux !== 0 && fr(nx, p.y), my = uy !== 0 && fr(p.x, ny);
  const boost = c => { const r = Math.abs(c) / tot, t = Math.max(0, Math.min(1, (r - .2) / .4)); return Math.sign(c) * (Math.abs(c) + (tot - Math.abs(c)) * t); };
  if (mx && !my) { const s = boost(ux) * dt; if (fr(p.x + s, p.y)) p.x += s; else p.x = nx; p.vy = 0; }
  else if (my && !mx) { const s = boost(uy) * dt; if (fr(p.x, p.y + s)) p.y += s; else p.y = ny; p.vx = 0; }
  else if (mx && my) { // 꼭지점: 각각은 되지만 대각선은 막힘 → 더 큰 성분 쪽으로만 이동
    if (Math.abs(ux) >= Math.abs(uy)) { const s = Math.sign(ux) * tot * dt; if (fr(p.x + s, p.y)) p.x += s; else p.y = ny; }
    else { const s = Math.sign(uy) * tot * dt; if (fr(p.x, p.y + s)) p.y += s; else p.x = nx; }
  } else { p.vx = 0; p.vy = 0; }
}

const srv = http.createServer((q, r) => {
  try {
    let f = decodeURIComponent(q.url.split('?')[0]); if (f === '/') f = '/index.html';
    const p = path.join(PUB, path.normalize(f));
    if (!p.startsWith(PUB)) { r.writeHead(403); return r.end(); }
    fs.readFile(p, (e, d) => {
      if (e) { r.writeHead(404); return r.end('404'); }
      const ext = path.extname(p); // 화면·설정 파일은 항상 최신본을 받게 하고, 음악은 캐시해도 됨
      r.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.mp3' ? 'public, max-age=86400' : 'no-cache' });
      r.end(d);
    });
  } catch { r.writeHead(400); r.end(); }
});

// 맵: 0 바닥, 1 선물, 2 사탕, 3 나무. 봄버맨처럼 나무 기둥을 격자로 세우고, 그 사이에 짧은 블록(1~2칸)을 흩뿌려 촘촘한 미로를 만듦.
// 가장 큰 열린 구역만 남기고 바닥 기믹을 깔아줌. 바닥(fl): 1 얼음판, 2~5 컨베이어(위·오른쪽·아래·왼쪽), 6·7 순간이동 패드(쌍)
function genMap(tries = 0) {
  const t = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x === 0 || y === 0 || x === W - 1 || y === H - 1) t[y * W + x] = 3;
  for (let y = 2; y < H - 1; y += 2) for (let x = 2; x < W - 1; x += 2) t[y * W + x] = 3; // 고정 기둥
  for (let i = 0, n = Math.floor(W * H / 7); i < n; i++) {
    const k = 1 + ri(3), len = 1 + ri(2), hor = Math.random() < .5, x = 1 + ri(W - 2), y = 1 + ri(H - 2);
    for (let j = 0; j < len; j++) { const cx = hor ? x + j : x, cy = hor ? y : y + j; if (cx > 0 && cy > 0 && cx < W - 1 && cy < H - 1 && !t[cy * W + cx]) t[cy * W + cx] = k; }
  }
  const pil = (x, y) => x % 2 === 0 && y % 2 === 0; // 기둥 위치
  let best = [], ok;
  for (let pass = 0; pass < 5; pass++) { // 긴 장애물 끊기 → 가장 큰 열린 구역 찾기 → 떨어진 구석 메우기 (메운 곳이 다시 길어지지 않게 3번 반복)
    for (const hz of [true, false]) for (let a = 1; a < (hz ? H : W) - 1; a++) {
      let run = 0; // 장애물이 5칸 넘게 이어지면 중간을 뚫어 줌 (기둥은 그대로)
      for (let b = 1; b < (hz ? W : H) - 1; b++) {
        const x = hz ? b : a, y = hz ? a : b;
        if (t[y * W + x]) { if (++run > 4) { const cx = pil(x, y) ? (hz ? x - 1 : x) : x, cy = pil(x, y) ? (hz ? y : y - 1) : y; t[cy * W + cx] = 0; run = 0; } } else run = 0;
      }
    }
    if (pass === 4) break; // 마지막 회차는 끊기만 함 (메우지 않음)
    const comp = new Int16Array(W * H), comps = [];
    for (let s = 0; s < W * H; s++) {
      if (t[s] || comp[s]) continue;
      const id = comps.length + 1, st = [s], cells = []; comp[s] = id;
      while (st.length) { const c = st.pop(); cells.push(c); for (const n of [c - 1, c + 1, c - W, c + W]) if (n >= 0 && n < W * H && !t[n] && !comp[n]) { comp[n] = id; st.push(n); } }
      comps.push(cells);
    }
    let bi = 0; comps.forEach((c, i) => { if (c.length > comps[bi].length) bi = i; });
    best = comps[bi]; ok = new Uint8Array(W * H); for (const c of best) ok[c] = 1;
    comps.forEach((cells, i) => { // 떨어진 구역: 크면 벽 한 칸을 뚫어 이어주고, 작거나 못 이으면 메움 (큰 덩어리가 생겨 장애물이 길어지는 것을 방지)
      if (i === bi) return; let opened = false;
      if (cells.length > 3) for (const c of cells) {
        for (const n of [c - 1, c + 1, c - W, c + W]) {
          const nx = n % W, ny = (n / W) | 0;
          if (!t[n] || pil(nx, ny) || nx < 1 || ny < 1 || nx > W - 2 || ny > H - 2) continue;
          if ([n - 1, n + 1, n - W, n + W].some(m => m >= 0 && m < W * H && comp[m] === bi + 1)) { t[n] = 0; opened = true; break; }
        }
        if (opened) break;
      }
      if (!opened) for (const c of cells) t[c] = 1;
    });
  }
  let bl = 0; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (t[y * W + x]) bl++;
  const fr = bl / ((W - 2) * (H - 2)); if ((fr < .36 || fr > .47) && tries < 60) return genMap(tries + 1); // 장애물 비율이 들쭉날쭉하면 다시 만듦
  const fl = new Uint8Array(W * H), tp = {};
  const put = (x, y, v) => { const c = y * W + x; if (x > 0 && y > 0 && x < W - 1 && y < H - 1 && ok[c] && !fl[c]) { fl[c] = v; return true; } return false; };
  for (let i = 0; i < 10; i++) { const w = 2 + ri(3), h = 2 + ri(2), x = 1 + ri(W - 2), y = 1 + ri(H - 2); for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) put(x + a, y + b, 1); }
  for (let i = 0; i < 6; i++) { // 컨베이어는 기둥 사이 통로(홀수 줄)를 따라 깜
    const d = ri(4), hz = d === 1 || d === 3, len = 3 + ri(3); let x = hz ? 1 + ri(W - 2) : 1 + 2 * ri(14), y = hz ? 1 + 2 * ri(14) : 1 + ri(H - 2);
    for (let j = 0; j < len; j++) { put(x, y, 2 + d); x += DV[d][0]; y += DV[d][1]; }
  }
  for (let k = 0; k < 2; k++) {
    for (let tries2 = 0; tries2 < 300; tries2++) {
      const a = best[ri(best.length)], b = best[ri(best.length)];
      if (fl[a] || fl[b] || Math.hypot(a % W - b % W, (a / W | 0) - (b / W | 0)) < 10) continue;
      fl[a] = fl[b] = 6 + k; tp[a] = b; tp[b] = a; break;
    }
  }
  return { t, spawn: best, fl, tp };
}

const priv = new Map(); // 비공개 방 (방 코드 → 방)
const mk = (name, bot) => ({ id: nid++, name, bot, ws: null, color: COLORS[ri(8)], hat: ri(4), x: 0, y: 0, fa: HP, ix: 0, iy: 0, score: 0, inv: 0, dead: 0, ep: 0, lastPos: 0, lastEm: 0, lastCh: 0, kills: 0, deaths: 0, stolen: 0, dist: 0, items: 0, streak: 0, best: 0, bs: [], fx: [0, 0, 0, 0, 0, 0, 0], vx: 0, vy: 0, tpc: 0, ch: 0, fire: false, ai: { t: 0 } });

class Room {
  constructor(pv) {
    const m = genMap(); this.t = m.t; this.fl = m.fl; this.tp = m.tp; this.spawn = m.spawn; this.priv = !!pv; this.code = ''; this.minpop = MINPOP;
    if (pv) { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; do { this.code = Array.from({ length: 5 }, () => A[ri(A.length)]).join(''); } while (priv.has(this.code)); } this.ps = new Map(); this.n = 0; this.ev = []; this.items = []; this.it = 3; this.iid = 1; this.state = 'play'; this.overT = 0; this.target = 0; this.overMsg = null;
    this.lt = performance.now(); this.acc = 0;
    this.iv = setInterval(() => { // 고정 간격(1/40초)으로 계산하되, 서버가 잠깐 느려져도 밀린 시간만큼 따라잡음(최대 6번) → 속도·위치가 뒤처지지 않음
      const n = performance.now(); this.acc += Math.min(.25, (n - this.lt) / 1000); this.lt = n;
      for (let k = 0; k < 6 && this.acc >= 1 / TICK; k++) { this.step(1 / TICK); this.acc -= 1 / TICK; }
    }, 1000 / TICK);
  }
  humans() { let n = 0; for (const p of this.ps.values()) if (!p.bot) n++; return n; }
  solid(x, y) { return x < 0 || y < 0 || x >= W || y >= H || this.t[(y | 0) * W + (x | 0)] !== 0; }
  free(x, y, r) { return !(this.solid(x - r, y - r) || this.solid(x + r, y - r) || this.solid(x - r, y + r) || this.solid(x + r, y + r)); }
  spawnP(p) { const c = this.spawn[ri(this.spawn.length)]; p.x = c % W + .5; p.y = ((c / W) | 0) + .5; p.inv = 2.5; p.dead = 0; p.ep++; p.lastPos = Date.now(); p.bs = []; p.vx = p.vy = 0; p.tpc = 0; p.fx.fill(0); p.fire = false; p.ch = 0; }
  add(p) { this.ps.set(p.id, p); this.spawnP(p); this.balance(); }
  del(id) { this.ps.delete(id); if (this.humans()) this.balance(); }
  balance() { // 사람+봇 합쳐 MINPOP명 유지, 사람이 늘면 봇이 빠짐
    const hu = this.humans(), need = hu >= MAXP ? 0 : Math.max(0, this.minpop - hu); // 방마다 봇으로 채우는 총 인원이 다름 (기본 16)
    const bots = [...this.ps.values()].filter(p => p.bot);
    while (bots.length > need) this.ps.delete(bots.pop().id);
    while (bots.length < need) { const vt = ri(6), b = mk(VN[vt][ri(3)] + (1 + ri(9)), true); b.hat = vt; b.color = '#888'; this.ps.set(b.id, b); this.spawnP(b); bots.push(b); }
    this.bcast({ t: 'r', p: [...this.ps.values()].map(p => [p.id, p.name, p.color, p.bot ? 1 : 0, p.hat]) });
  }
  bcast(o) { const s = JSON.stringify(o); for (const p of this.ps.values()) if (p.ws && p.ws.readyState === 1) p.ws.send(s); }
  goal() { return Math.max(3, this.target || Math.min(30, this.ps.size * 3)); } // 목표 점수: 방 만들 때 직접 정했으면 그 값, 아니면 (인원×3)과 30 중 낮은 값
  endGame(w) { // 목표 달성 → 게임 종료, 12초 동안 스코어보드를 보여주고 새 게임 시작
    this.state = 'over'; this.overT = 12;
    const rows = [...this.ps.values()].sort((a, b) => b.score - a.score || a.id - b.id).map(p => [p.id, p.name, p.score, p.bot ? 1 : 0, p.color, p.hat]);
    this.overMsg = { t: 'over', w: w.id, goal: this.goal(), rows, secs: 12, aw: this.awards() }; this.bcast(this.overMsg);
  }
  resetGame() {
    this.state = 'play'; this.overMsg = null; this.items = []; this.it = 3;
    for (const p of this.ps.values()) { p.score = 0; p.ix = p.iy = 0; p.kills = p.deaths = p.stolen = p.dist = p.items = p.streak = p.best = 0; this.spawnP(p); }
    this.bcast({ t: 'new' });
  }
  snap() {
    const P = [], B = [];
    for (const p of this.ps.values()) {
      P.push([p.id, r2(p.x), r2(p.y), r2(p.fa), p.dead > 0 ? 2 : p.inv > 0 ? 1 : 0, p.score, p.fx.reduce((m, v, i) => m | (v > 0 ? 1 << i : 0), 0), p.ep]);
      for (const b of p.bs) B.push([r2(b.x), r2(b.y), p.id, Math.round(Math.atan2(b.dy, b.dx) * 1000) / 1000, b.big ? 1 : 0]);
    }
    this.bcast({ t: 's', p: P, b: B, i: this.items.map(i => [i.id, i.x, i.y, i.k]), e: this.ev, g: this.goal() }); this.ev = [];
  }
  max(p) { return p.fx[3] > 0 ? 2 : 1; }
  release(p) { // 눌렀다 떼는 순간 바로 발사. 사거리 3칸(+아이템 2칸). 무적·사망 중에는 공격 불가
    if (p.inv > 0 || p.dead > 0 || p.bs.length >= this.max(p)) return;
    p.bs.push({ x: p.x, y: p.y, dx: Math.round(Math.cos(p.fa)), dy: Math.round(Math.sin(p.fa)), left: RANGE + (p.fx[1] > 0 ? 2 : 0), big: p.fx[4] > 0 });
  }
  emote(p, k) { this.bcast({ t: 'em', id: p.id, k }); } // 말풍선 이모트 (0 😄 1 ❄️ 2 ❤️ 3 😜 4 😱 5 👍)
  kill(k, v) {
    if (v.fx[2] > 0) { v.fx[2] = 0; this.ev.push(['blk', r2(v.x), r2(v.y), v.id]); return; } // 방탄조끼가 한 번 막아줌
    const goal = this.goal(), cap = Math.ceil(goal * (k.fx[6] > 0 ? .3 : .2)); // 한 번에 빼앗는 점수는 목표의 20%(장갑 30%)까지
    let s = Math.min(Math.floor(v.score * (k.fx[6] > 0 ? .5 : .3)), cap); // 처치 +1, 상대 점수의 30%(장갑이면 50%) 강탈
    s = Math.min(s, Math.max(0, goal - 2 - k.score)); // 빼앗은 점수만으로는 목표에 닿지 않음: 마지막 한 점은 직접 처치로
    k.score += 1 + s; v.score -= s;
    k.kills++; k.stolen += s; k.streak++; if (k.streak > k.best) k.best = k.streak; v.deaths++; v.streak = 0; // 시상식용 기록
    this.ev.push(['hit', r2(v.x), r2(v.y), v.id, k.id, s, k.streak]); // 누가 누구를 맞췄는지·빼앗은 점수·연속 처치 수
    if (k.bot && Math.random() < .5) this.emote(k, Math.random() < .5 ? 3 : 0);
    if (v.bot && Math.random() < .5) this.emote(v, 4);
    v.dead = 2; v.bs = []; v.fire = false; v.ch = 0; v.fx.fill(0); v.vx = v.vy = 0; // 2초 동안 쓰러져 있다가 부활
    if (k.score >= this.goal()) this.endGame(k);
  }
  awards() { // 시상식 칭호: [제목, 선수 id, 기록]
    const L = [...this.ps.values()], best = (f, min) => { let b = null; for (const p of L) if (f(p) >= min && (!b || f(p) > f(b))) b = p; return b; };
    return [['🎯 저격왕', best(p => p.kills, 1), p => p.kills + '번 명중'], ['😭 눈물의 샌드백', best(p => p.deaths, 1), p => p.deaths + '번 맞음'],
      ['🏃 도망왕', best(p => p.dist, 8), p => Math.round(p.dist) + '칸 이동'], ['🦹 점수 도둑', best(p => p.stolen, 1), p => p.stolen + '점 빼앗음'],
      ['🔥 연속 처치왕', best(p => p.best, 2), p => p.best + '연속 처치'], ['🎁 선물 수집가', best(p => p.items, 1), p => p.items + '개 획득']]
      .filter(a => a[1]).map(a => [a[0], a[1].id, a[2](a[1])]);
  }
  clear(p, q) { // 둘 사이에 장애물이 없는지 (직선)
    const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) * 3);
    for (let i = 1; i < n; i++) { const k = i / n; if (this.solid(p.x + (q.x - p.x) * k, p.y + (q.y - p.y) * k)) return false; }
    return true;
  }
  ai(p, dt) { // 공격이 4방향뿐이라, 상대와 같은 줄(가로/세로)에 서서 쏘도록 움직임
    const a = p.ai; a.t -= dt; if (a.t > 0) return; a.t = .2 + Math.random() * .3;
    const stuck = (p.ix || p.iy) && a.px !== undefined && Math.hypot(p.x - a.px, p.y - a.py) < .12; a.px = p.x; a.py = p.y;
    let q = null, bd = 1e9;
    for (const o of this.ps.values()) { if (o === p || o.dead > 0) continue; const d = (o.x - p.x) ** 2 + (o.y - p.y) ** 2; if (d < bd) { bd = d; q = o; } }
    p.ix = p.iy = 0;
    if (!q || stuck || Math.random() < .15) { const an = Math.random() * 6.2832; p.ix = Math.cos(an); p.iy = Math.sin(an); return; }
    const dx = q.x - p.x, dy = q.y - p.y, ax = Math.abs(dx), ay = Math.abs(dy), tol = .5, reach = RANGE + (p.fx[1] > 0 ? 2 : 0) + .3;
    const vert = ax < tol && ay <= reach, hor = ay < tol && ax <= reach;
    if ((vert || hor) && this.clear(p, q)) {
      p.fa = vert ? (dy < 0 ? -HP : HP) : (dx < 0 ? Math.PI : 0); const dist = vert ? ay : ax;
      if (p.bs.length < this.max(p) && Math.random() < .6) this.release(p);
      return;
    }
    if (ax < tol) p.iy = Math.sign(dy); else if (ay < tol) p.ix = Math.sign(dx); // 같은 줄이면 거리를 좁힘
    else if ((ax < ay) !== (Math.random() < .3)) p.ix = Math.sign(dx); else p.iy = Math.sign(dy); // 아니면 줄을 맞춤 (가끔 반대 축으로 돌아감)
  }
  step(dt) {
    if (this.state === 'over') { this.overT -= dt; if (this.overT <= 0) this.resetGame(); else if (++this.n % SEND === 0) this.snap(); return; } // 종료 화면 동안은 게임이 멈춤
    for (const p of this.ps.values()) {
      if (p.dead > 0) { p.dead -= dt; if (p.dead <= 0) this.spawnP(p); continue; } // 쓰러진 동안은 아무것도 못 함 → 1초 뒤 부활(무적 시작)
      if (p.bot) this.ai(p, dt);
      if (p.inv > 0) p.inv -= dt;
      for (let i = 0; i < 7; i++) if (p.fx[i] > 0) p.fx[i] -= dt;
      const ox0 = p.x, oy0 = p.y, sp = SPD * (p.fx[0] > 0 ? 1.6 : 1), cell = (p.y | 0) * W + (p.x | 0), f = this.fl[cell], im = Math.hypot(p.ix, p.iy);
      if (im > .2) p.fa = face(p.ix, p.iy, p.fa); // 이동은 어느 각도든, 바라보는(발사) 방향은 4방향
      const wx = p.ix * sp, wy = p.iy * sp;
      if (f === 1) { const k = Math.min(1, dt * 1.6); p.vx += (wx - p.vx) * k; p.vy += (wy - p.vy) * k; } // 얼음판: 천천히 가속·감속(미끄러짐)
      else { p.vx = wx; p.vy = wy; }
      let ux = p.vx, uy = p.vy; if (f >= 2 && f <= 5) { ux += DV[f - 2][0] * BELT; uy += DV[f - 2][1] * BELT; } // 컨베이어: 화살표 방향으로 밀림
      const fr = (x, y) => this.free(x, y, R);
      if (f === 1) { if (fr(p.x + ux * dt, p.y)) p.x += ux * dt; else p.vx = 0; if (fr(p.x, p.y + uy * dt)) p.y += uy * dt; else p.vy = 0; }
      else moveStep(p, ux, uy, dt, fr);
      if (f !== 1 && im > .2) { // 좁은 통로 진입 보정: 입력이 축에 거의 맞을 때만 칸 중앙 쪽으로 살짝 끌어줌
        const bx = ux !== 0 && !fr(p.x + ux * dt, p.y), by = uy !== 0 && !fr(p.x, p.y + uy * dt);
        if (bx && Math.abs(uy) < Math.abs(ux) * .4) { const cy = (p.y | 0) + .5, ay = p.y + Math.sign(cy - p.y) * Math.min(Math.abs(cy - p.y), Math.abs(ux) * dt); if (fr(p.x, ay)) p.y = ay; }
        if (by && Math.abs(ux) < Math.abs(uy) * .4) { const cx = (p.x | 0) + .5, ax = p.x + Math.sign(cx - p.x) * Math.min(Math.abs(cx - p.x), Math.abs(uy) * dt); if (fr(ax, p.y)) p.x = ax; }
      }
      p.dist += Math.hypot(p.x - ox0, p.y - oy0);
      if (p.tpc > 0) p.tpc -= dt;
      else if (f >= 6) { // 순간이동 패드: 짝 패드로 이동 (1.2초 동안은 다시 안 걸림)
        const d = this.tp[cell];
        if (d !== undefined) { this.ev.push(['tp', r2(p.x), r2(p.y), p.id]); p.x = d % W + .5; p.y = ((d / W) | 0) + .5; p.vx = p.vy = 0; p.tpc = 1.2; p.ep++; p.lastPos = Date.now(); this.ev.push(['tp', r2(p.x), r2(p.y), p.id]); }
      }
      for (let j = this.items.length - 1; j >= 0; j--) { // 아이템 획득 (효과 15초)
        const it = this.items[j];
        if ((it.x - p.x) ** 2 + (it.y - p.y) ** 2 < .36) { p.fx[it.k] = 10; p.items++; this.items.splice(j, 1); this.ev.push(['get', r2(it.x), r2(it.y), p.id, it.k]); }
      }
    }
    this.it -= dt; // 10~15초마다 아이템 생성, 맵에는 최대 6개
    if (this.it <= 0) {
      this.it = 10 + Math.random() * 5;
      if (this.items.length < 6) { const c = this.spawn[ri(this.spawn.length)]; this.items.push({ id: this.iid++, x: c % W + .5, y: ((c / W) | 0) + .5, k: ri(7) }); }
    }
    for (const p of this.ps.values()) {
      for (let i = p.bs.length - 1; i >= 0; i--) {
        const b = p.bs[i], s = BSPD * dt; b.x += b.dx * s; b.y += b.dy * s; b.left -= s;
        if (this.solid(b.x, b.y) || b.left <= 0) { p.bs.splice(i, 1); continue; }
        const hr = b.big ? .42 : .16;
        for (const q of this.ps.values()) {
          if (q === p || q.inv > 0 || q.dead > 0) continue;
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
      if (m.mode === 'create') { room = new Room(true); priv.set(room.code, room); room.target = Math.max(0, Math.min(200, parseInt(m.goal) || 0)); room.minpop = m.bots >= 0 ? Math.min(30, Math.floor(m.bots)) : MINPOP; }
      else if (m.mode === 'join' && code) {
        const r = priv.get(code);
        if (!r || r.humans() >= MAXP) { me = null; return ws.send(JSON.stringify({ t: 'err', m: r ? '방이 가득 찼어요.' : '방 코드를 찾을 수 없어요.' })); }
        room = r;
      } else { room = [...rooms].find(r => r.humans() < MAXP); if (!room) { room = new Room(false); rooms.add(room); } }
      ws.send(JSON.stringify({ t: 'w', id: me.id, w: W, h: H, m: Array.from(room.t).join(''), f: Array.from(room.fl).join(''), k: room.code, v: VERSION }));
      room.add(me); if (room.overMsg) ws.send(JSON.stringify(room.overMsg));
    } else if (me && m.t === 'in') {
      { let x = Number(m.x) || 0, y = Number(m.y) || 0; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } me.ix = x; me.iy = y; }
      // 내 위치는 내 화면(클라이언트)이 정확히 알고 있으므로 그 값을 따라감 → 서버가 뒤처져도 내 캐릭터가 뒤로 끌려가지 않음.
      // 순간이동·부활로 서버가 위치를 옮기면 ep(번호)가 바뀌어 옛 위치는 무시되고, 너무 멀거나 벽 안이면 무시.
      if (room && room.state === 'play' && me.dead <= 0 && m.e === me.ep && Number.isFinite(m.px) && Number.isFinite(m.py)) {
        const now = Date.now(), dt = Math.min(.6, (now - me.lastPos) / 1000), lim = SPD * 1.6 * 1.3 * dt + .6;
        if (Math.hypot(m.px - me.x, m.py - me.y) <= lim && room.free(m.px, m.py, R)) { me.x = m.px; me.y = m.py; me.lastPos = now; }
      }
    } else if (me && m.t === 'ch') { // 채팅 (0.8초에 한 번, 최대 60자, 같은 방 사람에게만)
      const now = Date.now(); let tx = String(m.m || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
      if (room && tx && now - me.lastCh > 800) { me.lastCh = now; tx = tx.replace(new RegExp(BAD.source, 'gi'), '***'); room.bcast({ t: 'ch', id: me.id, m: tx }); }
    } else if (me && m.t === 'em') { // 이모트 (0.7초에 한 번까지)
      const now = Date.now(); if (room && Number.isInteger(m.k) && m.k >= 0 && m.k < 6 && now - me.lastEm > 700) { me.lastEm = now; room.emote(me, m.k); }
    } else if (me && m.t === 'sh') { // 눌렀다 떼는 순간 발사. d: 0 오른쪽 · 1 아래 · 2 왼쪽 · 3 위 (없으면 바라보는 방향)
      if (room.state === 'play') { if (m.d === 0 || m.d === 1 || m.d === 2 || m.d === 3) me.fa = [0, HP, Math.PI, -HP][m.d]; room.release(me); }
    }
  });
  ws.on('close', () => {
    if (!room || !me) return;
    room.del(me.id);
    if (!room.humans()) { clearInterval(room.iv); rooms.delete(room); if (room.code) priv.delete(room.code); } // 모두 나가면 방 삭제 → 다음 첫 입장 때 새 맵
  });
});
srv.listen(PORT, () => console.log('Snowfight.io → http://localhost:' + PORT));
