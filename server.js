// Lantern Chips: private play-chip game. No dependencies. Run: node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const ROOM = process.env.ROOM_CODE || crypto.randomBytes(4).toString('hex');
const START = 1000, MIN = 10, MAX = 500;
const PLINKO = [10, 4, 1.5, 0.7, 0.4, 0.7, 1.5, 4, 10];
const WHEEL = 'TATRTATATRTATRTA'.split(''); // T = teal, A = amber, R = rose
const PAYS = { T: 2, A: 3, R: 5 };
const players = new Map(); // token -> player (kept in memory only)
let failedJoins = 0, pot = 500;
let seq = 0, roundId = 0, round = null, lastSpin = null;
const events = [], seats = new Map(); // what everyone else gets to see
const live = p => Date.now() - (p.seen || 0) < 5000;
const seatOk = n => Number.isInteger(n) && n >= 0 && n < 200;
function publish(e) { events.push({ seq: ++seq, ...e }); if (events.length > 60) events.shift(); }
function wheelBet(p, { color, bet, seat }) {
  if (!Object.hasOwn(PAYS, color) || !seatOk(seat)) return { error: 'Pick a colour.' };
  if (!Number.isInteger(bet) || bet < MIN || bet > MAX) return { error: `Bet ${MIN} to ${MAX} chips.` };
  if (bet > p.chips) return { error: 'Not enough chips.' };
  if (lastSpin && Date.now() - lastSpin.at < 4000) return { error: 'Wheel is still spinning.' };
  if (round && round.bets.some(b => b.p === p)) return { error: 'You already bet this round.' };
  if (!round) {
    round = { bets: [], endsAt: Date.now() + 8000 };
    setTimeout(() => {
      const index = crypto.randomInt(WHEEL.length);
      const bets = round.bets.map(b => {
        const win = WHEEL[index] === b.color ? b.bet * PAYS[b.color] : 0;
        b.p.chips += win; b.p.waiting = false;
        return { name: b.p.name, seat: b.seat, color: b.color, bet: b.bet, win };
      });
      lastSpin = { id: ++roundId, index, bets, at: Date.now() };
      round = null;
    }, 8000);
  }
  p.chips -= bet; p.waiting = true;
  round.bets.push({ p, color, bet, seat });
  return { chips: p.chips };
}
const wheelState = () => ({
  left: round ? Math.max(0, Math.ceil((round.endsAt - Date.now()) / 1000)) : 0,
  bets: round ? round.bets.map(b => ({ name: b.p.name, color: b.color, bet: b.bet, seat: b.seat })) : [],
  result: lastSpin
});
function hands() {
  for (const [seat, h] of seats) if (!live(h.p) || (h.view.done && Date.now() - h.at > 20000)) seats.delete(seat);
  return [...seats].map(([seat, h]) => ({ seat, name: h.p.name, player: h.view.player, dealer: h.view.dealer, done: h.view.done, note: h.view.note, total: h.view.total }));
}
setInterval(() => { failedJoins = 0; }, 60000);

const num = (v, max) => Number.isFinite(v) ? Math.max(-max, Math.min(max, v)) : 0;
const board = () => [...players.values()]
  .map(p => ({ name: p.name, chips: p.chips, x: p.x || 0, z: p.z || 0, r: p.r || 0, live: Date.now() - (p.seen || 0) < 5000 }))
  .sort((a, b) => b.chips - a.chips);

function play(p, body) {
  const bet = body.bet;
  if (!Number.isInteger(bet) || bet < MIN || bet > MAX) return { error: `Bet ${MIN} to ${MAX} chips.` };
  if (bet > p.chips) return { error: 'Not enough chips.' };
  if (Date.now() - p.last < 1500 - (body.game === 'slots' ? 350 * ups(p).turbo : 0)) return { error: 'Wait for the current round.' };
  if (body.game === 'plinko') {
    p.last = Date.now();
    const steps = Array.from({ length: 8 }, () => crypto.randomInt(2));
    const slot = steps.reduce((a, b) => a + b, 0);
    const win = Math.floor(bet * PLINKO[slot]);
    p.chips += win - bet;
    return { steps, win, chips: p.chips };
  }
  if (body.game === 'slots' && ['comet', 'kraken', 'prism'].includes(body.kind)) {
    p.last = Date.now();
    const reels = [0, 1, 2].map(() => crypto.randomInt(5));
    const [a, b, c] = reels, triple = a === b && b === c, pair = !triple && (a === b || b === c || a === c);
    const out = { reels };
    let win = triple ? bet * [5, 8, 10, 15, 25][a] : pair ? bet : 0;
    if (body.kind === 'comet') {
      const swirls = reels.filter(x => x === 4).length;
      pot += Math.ceil(bet * 0.1);
      if (swirls === 3) { win = pot; pot = 500; out.note = 'JACKPOT! ' + win; }
      else if (swirls === 2) { out.wheel = crypto.randomInt(8); win = bet * [1, 2, 3, 5, 2, 10, 3, 5][out.wheel]; }
    } else if (body.kind === 'kraken') {
      const f = p.fight || (p.fight = { hero: 60, monster: 80, spent: 0 });
      f.spent += bet;
      win = triple ? bet * [10, 12, 8, 6, 15][a] : pair ? Math.floor(bet / 2) : 0;
      for (const x of reels) { if (x === 0) f.monster -= 6; if (x === 1) f.monster -= 12; if (x === 2) f.hero = Math.min(60, f.hero + 10); }
      if (f.monster > 0 && !reels.includes(3)) f.hero -= 8;
      if (f.monster <= 0) { const bounty = Math.floor(f.spent * 0.4); win += bounty; out.note = 'Kraken sunk! +' + bounty; p.fight = null; }
      else if (f.hero <= 0) { out.note = 'Hero fell. New fight!'; p.fight = null; }
      const now = p.fight || { hero: 60, monster: 80 };
      out.hero = now.hero; out.monster = now.monster;
    }
    const u = ups(p);
    if (win > 0) win = Math.floor(win * (1 + 0.1 * u.pay));
    else if (crypto.randomInt(100) < 5 * u.luck) { win = bet; out.note = 'Lucky charm saved your bet!'; }
    p.chips += win - bet;
    return { ...out, win, chips: p.chips };
  }
  return { error: 'Unknown game.' };
}

const ups = p => p.up || (p.up = { luck: 0, pay: 0, turbo: 0 });
const draw = () => ({ r: ['A','2','3','4','5','6','7','8','9','10','J','Q','K'][crypto.randomInt(13)], s: '♠♥♦♣'[crypto.randomInt(4)] });
function total(cards) {
  let sum = 0, aces = 0;
  for (const c of cards) { sum += c.r === 'A' ? 11 : Number(c.r) || 10; if (c.r === 'A') aces++; }
  while (sum > 21 && aces--) sum -= 10;
  return sum;
}
function blackjack(p, { action, bet }) {
  if (Date.now() - (p.lastCard || 0) < 300) return { error: 'Too fast.' };
  p.lastCard = Date.now();
  let h = p.hand;
  if (action === 'deal') {
    if (h) return view(p, false);
    if (!Number.isInteger(bet) || bet < MIN || bet > MAX) return { error: `Bet ${MIN} to ${MAX} chips.` };
    if (bet > p.chips) return { error: 'Not enough chips.' };
    p.chips -= bet;
    h = p.hand = { bet, player: [draw(), draw()], dealer: [draw(), draw()] };
    return total(h.player) === 21 || total(h.dealer) === 21 ? finish(p) : view(p, false);
  }
  if (!h) return { error: 'Press DEAL first.' };
  if (action === 'hit') { h.player.push(draw()); return total(h.player) >= 21 ? finish(p) : view(p, false); }
  if (action === 'stand') return finish(p);
  if (action === 'double') {
    if (h.player.length !== 2 || p.chips < h.bet) return { error: 'Cannot double now.' };
    p.chips -= h.bet; h.bet *= 2; h.player.push(draw());
    return finish(p);
  }
  return { error: 'Unknown action.' };
}
function view(p, done, extra = {}) {
  const h = p.hand;
  return { player: h.player, dealer: done ? h.dealer : [h.dealer[0], null], total: total(h.player), done, chips: p.chips, ...extra };
}
function finish(p) {
  const h = p.hand, mine = total(h.player);
  const natural = cards => cards.length === 2 && total(cards) === 21;
  if (mine <= 21 && !natural(h.player) && !natural(h.dealer)) while (total(h.dealer) < 17) h.dealer.push(draw());
  const theirs = total(h.dealer);
  let win = 0, note = 'Dealer wins';
  if (mine > 21) note = 'Bust';
  else if (natural(h.player) && !natural(h.dealer)) { win = Math.floor(h.bet * 2.5); note = 'Blackjack!'; }
  else if (natural(h.dealer) && !natural(h.player)) note = 'Dealer blackjack';
  else if (theirs > 21 || mine > theirs) { win = h.bet * 2; note = 'You win'; }
  else if (mine === theirs) { win = h.bet; note = 'Push'; }
  p.chips += win;
  const result = view(p, true, { win, paid: h.bet, note, dealerTotal: theirs });
  p.hand = null;
  return result;
}

function api(url, body) {
  if (url === '/api/join') {
    if (failedJoins >= 20) return { error: 'Too many wrong codes. Wait a minute.' };
    if (body.room !== ROOM) { failedJoins++; return { error: 'Wrong room code.' }; }
    const name = String(body.name || '').trim().slice(0, 16);
    if (!name) return { error: 'Enter a name.' };
    if ([...players.values()].some(p => p.name.toLowerCase() === name.toLowerCase())) return { error: 'Name taken.' };
    if (players.size >= 20) return { error: 'Room is full.' };
    const token = crypto.randomUUID();
    players.set(token, { name, chips: START, last: 0 });
    return { token, seq };
  }
  const p = players.get(body.token);
  if (!p) return { error: 'Please join again.', rejoin: true };
  if (url === '/api/state') {
    p.x = num(body.x, 59); p.z = num(body.z, 145); p.r = num(body.r, 7); p.seen = Date.now();
    return { chips: p.chips, me: p.name, board: board(), pot, up: ups(p),
      events: events.filter(e => e.seq > body.since), seq, hands: hands(), wheel: wheelState() };
  }
  if (url === '/api/play') {
    const r = play(p, body);
    if (!r.error && seatOk(body.seat)) publish({ ...r, chips: undefined, name: p.name, seat: body.seat, game: body.game, bet: body.bet });
    return r;
  }
  if (url === '/api/wheel') return wheelBet(p, body);
  if (url === '/api/blackjack') {
    const r = blackjack(p, body);
    if (!r.error && seatOk(body.seat)) {
      for (const [seat, h] of seats) if (h.p === p) seats.delete(seat);
      seats.set(body.seat, { p, view: r, at: Date.now() });
    }
    return r;
  }
  if (url === '/api/upgrade') {
    const u = ups(p), k = body.which;
    if (!Object.hasOwn(u, k)) return { error: 'Unknown upgrade.' };
    if (u[k] >= 3) return { error: 'Already maxed.' };
    const price = [500, 1200, 2500][u[k]];
    if (p.chips < price) return { error: 'You need ' + price + ' chips.' };
    p.chips -= price; u[k]++;
    return { up: u, chips: p.chips };
  }
  if (url === '/api/refill') {
    if (p.chips >= MIN || p.hand || p.waiting) return { error: 'Refill is available below 10 chips.' };
    p.chips = START;
    return { chips: p.chips };
  }
  return { error: 'Not found.' };
}

http.createServer((req, res) => {
  const send = (code, type, data) => { res.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' }); res.end(data); };
  if (req.method === 'GET' && req.url === '/') {
    return send(200, 'text/html; charset=utf-8', fs.readFileSync(path.join(__dirname, 'public/index.html')));
  }
  if (req.method !== 'POST') return send(404, 'text/plain', 'Not found');
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1000) req.destroy(); });
  req.on('end', () => {
    let body;
    try { body = JSON.parse(raw) || {}; } catch { return send(400, 'text/plain', 'Bad request'); }
    send(200, 'application/json', JSON.stringify(api(req.url, body)));
  });
}).listen(PORT, () => console.log(`Open http://localhost:${PORT}\nRoom code: ${ROOM}`));
