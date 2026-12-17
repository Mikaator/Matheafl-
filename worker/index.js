/*
 * matheafl – Worker
 * - liefert die statischen Seiten aus public/ (Version 1 und /vers2)
 * - /api/lobby…: Mehrspieler-Lobby für "Zusammen ausprobieren" (ein Durable Object pro Lobby, Live-Verbindung per WebSocket)
 */
import { DurableObject } from 'cloudflare:workers';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LIFETIME_MS = 24 * 3600 * 1000;
const MAX_PLAYERS = 60;

function rand(n, chars) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  let s = '';
  for (let i = 0; i < n; i++) s += (chars || 'abcdefghijklmnopqrstuvwxyz0123456789')[a[i] % (chars || 'abcdefghijklmnopqrstuvwxyz0123456789').length];
  return s;
}
function json(obj, status) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
function cleanName(s) {
  s = String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20);
  return s || 'Gast';
}
function cleanAv(s) {
  const m = /^c(\d{1,2})e(\d)m(\d)x(\d)$/.exec(String(s || ''));
  if (!m) return null;
  return 'c' + (+m[1] % 12) + 'e' + (+m[2] % 4) + 'm' + (+m[3] % 4) + 'x' + (+m[4] % 4);
}
function cleanGame(g) {
  if (!g || typeof g !== 'object' || g.mode !== 'bet') return { mode: 'route' };
  let params = {};
  try { const j = JSON.stringify(g.params || {}); if (j.length <= 2000) params = JSON.parse(j); } catch (e) {}
  return { mode: 'bet', scen: String(g.scen || '').replace(/[^a-z0-9_]/gi, '').slice(0, 20), params };
}
function avColor(av) { const m = /^c(\d+)/.exec(av || ''); return m ? +m[1] % 12 : 0; }
function validRoute(r) {
  if (!r || typeof r !== 'object') return null;
  const p = (q) => q && isFinite(q.lat) && isFinite(q.lon) && Math.abs(q.lat) <= 85 && Math.abs(q.lon) <= 180 ? { lat: +q.lat, lon: +q.lon } : null;
  const s = p(r.s), t = p(r.t);
  if (!s || !t) return null;
  return { s, t, mode: r.mode === 'foot' ? 'foot' : 'car' };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === '/api/lobby' && req.method === 'POST') {
      let body;
      try { body = await req.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
      const route = validRoute(body && body.route);
      if (!route) return json({ error: 'route fehlt' }, 400);
      for (let i = 0; i < 6; i++) {
        const code = rand(5, CODE_CHARS);
        const stub = env.LOBBY.get(env.LOBBY.idFromName(code));
        const r = await stub.fetch('https://lobby/init', { method: 'POST', body: JSON.stringify({ code, route }) });
        if (r.status === 200) return json(await r.json());
      }
      return json({ error: 'kein freier Code' }, 503);
    }

    const m = path.match(/^\/api\/lobby\/([A-Z0-9]{4,8})(\/ws)?$/);
    if (m) {
      const stub = env.LOBBY.get(env.LOBBY.idFromName(m[1]));
      return stub.fetch(new Request('https://lobby/' + (m[2] ? 'ws' : 'info'), req));
    }

    return env.ASSETS.fetch(req);
  }
};

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.st = null;
    this.routes = {};
    ctx.blockConcurrencyWhile(async () => {
      this.st = (await ctx.storage.get('st')) || null;
      if (this.st) {
        const list = await ctx.storage.list({ prefix: 'r:' });
        list.forEach((v, k) => { this.routes[k.slice(2)] = v; });
      }
    });
  }

  save() { return this.ctx.storage.put('st', this.st); }

  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/init') {
      if (this.st) return new Response('exists', { status: 409 });
      const b = await req.json();
      this.st = { code: b.code, hostToken: rand(24), route: b.route, phase: 'lobby', step: 0, players: {}, order: 0, created: Date.now(), drawStart: 0, round: 0, scored: 0, opts: { multi: false, limit: 0 } };
      await this.save();
      await this.ctx.storage.setAlarm(Date.now() + LIFETIME_MS);
      return json({ code: b.code, hostToken: this.st.hostToken });
    }
    if (!this.st) return json({ error: 'Lobby nicht gefunden' }, 404);
    if (u.pathname === '/info') {
      return json({ code: this.st.code, route: this.st.route, phase: this.st.phase, players: Object.keys(this.st.players).length });
    }
    if (u.pathname === '/ws') {
      if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('WebSocket erwartet', { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ role: null, id: null });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response('not found', { status: 404 });
  }

  async webSocketMessage(ws, raw) {
    let m;
    try { m = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch (e) { return; }
    const st = this.st;
    if (!st) { ws.send(JSON.stringify({ type: 'error', msg: 'Lobby existiert nicht mehr' })); return; }
    const a = ws.deserializeAttachment() || {};

    if (m.type === 'ping') { ws.send('{"type":"pong"}'); return; }

    if (m.type === 'hello') {
      if (m.role === 'host') {
        if (m.token !== st.hostToken) { ws.send(JSON.stringify({ type: 'error', msg: 'Kein Host-Zugang für diese Lobby' })); return; }
        ws.serializeAttachment({ role: 'host', id: null });
      } else {
        let id = m.id && st.players[m.id] ? m.id : null;
        if (!id) {
          if (Object.keys(st.players).length >= MAX_PLAYERS) { ws.send(JSON.stringify({ type: 'error', msg: 'Die Lobby ist voll' })); return; }
          if (st.phase === 'reveal') { ws.send(JSON.stringify({ type: 'error', msg: 'Die Runde läuft schon, du kannst nur noch zuschauen' })); ws.serializeAttachment({ role: 'viewer', id: null }); this.sendState(ws); return; }
          id = rand(10);
          const av = cleanAv(m.av) || ('c' + (st.order % 12) + 'e0m0x0');
          st.players[id] = { name: cleanName(m.name), av, color: avColor(av), n: st.order++, submitted: false, len: null, at: null, joined: Date.now() };
          await this.save();
        } else if (m.name || m.av) {
          if (m.name) st.players[id].name = cleanName(m.name);
          const av = cleanAv(m.av);
          if (av) { st.players[id].av = av; st.players[id].color = avColor(av); }
          await this.save();
        }
        ws.serializeAttachment({ role: 'player', id });
      }
      this.broadcast();
      return;
    }

    if (a.role === 'player' && st.players[a.id]) {
      const p = st.players[a.id];
      if (m.type === 'submit' && st.phase === 'draw') {
        const lim = (st.opts && st.opts.limit) || 0;
        if (lim && Date.now() - st.drawStart > lim * 1000 + 4000) { ws.send(JSON.stringify({ type: 'error', msg: 'Die Zeit ist abgelaufen' })); return; }
        if (!Array.isArray(m.geo) || m.geo.length < 2 || m.geo.length > 4000 || !isFinite(m.len) || m.len <= 0) return;
        const geo = m.geo.map((q) => [Math.round(+q[0] * 1e6) / 1e6, Math.round(+q[1] * 1e6) / 1e6]).filter((q) => isFinite(q[0]) && isFinite(q[1]));
        this.routes[a.id] = geo;
        p.submitted = true;
        p.len = Math.round(+m.len * 10) / 10;
        p.edges = Math.min(9999, m.edges | 0);
        p.at = Date.now() - (st.drawStart || Date.now());
        await this.ctx.storage.put('r:' + a.id, geo);
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'bet' && st.phase === 'draw' && st.game && st.game.mode === 'bet') {
        const lim = (st.opts && st.opts.limit) || 0;
        if (lim && Date.now() - st.drawStart > lim * 1000 + 4000) { ws.send(JSON.stringify({ type: 'error', msg: 'Die Zeit ist abgelaufen' })); return; }
        p.bet = Math.max(0, Math.min(9, m.opt | 0));
        p.submitted = true;
        p.at = Date.now() - (st.drawStart || Date.now());
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'unsubmit' && st.phase === 'draw') {
        p.submitted = false;
        p.bet = null;
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'profile') {
        if (m.name) p.name = cleanName(m.name);
        const av = cleanAv(m.av);
        if (av) { p.av = av; p.color = avColor(av); }
        await this.save();
        this.broadcast();
        return;
      }
    }

    if (a.role === 'host') {
      if (m.type === 'phase' && ['lobby', 'draw', 'reveal'].indexOf(m.phase) >= 0) {
        if (m.phase === 'draw' && st.phase !== 'draw') {
          st.drawStart = Date.now();
          st.round = (st.round || 0) + 1;
          st.game = cleanGame(m.game);
          st.outcome = null;
          for (const id in st.players) st.players[id].bet = null;
          for (const id in st.players) { st.players[id].submitted = false; st.players[id].len = null; st.players[id].at = null; }
          this.routes = {};
          const keys = await this.ctx.storage.list({ prefix: 'r:' });
          await this.ctx.storage.delete(Array.from(keys.keys()));
        }
        st.phase = m.phase;
        st.step = Math.max(0, Math.min(999, m.step | 0));
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'outcome' && st.phase === 'reveal' && st.outcome == null) {
        st.outcome = (m.seed >>> 0) || 1;
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'opts' && m.opts) {
        const lim = [0, 30, 45, 60, 90, 120, 180].indexOf(m.opts.limit | 0) >= 0 ? m.opts.limit | 0 : 0;
        st.opts = { multi: !!m.opts.multi, limit: lim };
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'score' && m.pts && (m.round | 0) === st.round && st.scored !== st.round) {
        for (const id in st.players) {
          const v = Math.max(0, Math.min(5000, (m.pts[id] | 0)));
          const p = st.players[id];
          p.total = (p.total || 0) + v;
          p.hist = (p.hist || []).concat([v]).slice(-50);
        }
        st.scored = st.round;
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'resetScores') {
        for (const id in st.players) { st.players[id].total = 0; st.players[id].hist = []; }
        st.scored = st.round;
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'jams' && Array.isArray(m.jams)) {
        const ok = [1, 2, 3, 5];
        st.jams = m.jams.slice(0, 300).map((j) => ({ lat: +j.lat, lon: +j.lon, r: Math.max(20, Math.min(500, +j.r || 100)), f: ok.indexOf(+j.f) >= 0 ? +j.f : 3 }))
          .filter((j) => isFinite(j.lat) && isFinite(j.lon) && Math.abs(j.lat) <= 85 && Math.abs(j.lon) <= 180)
          .map((j) => ({ lat: Math.round(j.lat * 1e6) / 1e6, lon: Math.round(j.lon * 1e6) / 1e6, r: Math.round(j.r), f: j.f }));
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'route') {
        const route = validRoute(m.route);
        if (!route) return;
        st.route = route;
        st.jams = [];
        st.phase = 'lobby';
        st.step = 0;
        for (const id in st.players) { st.players[id].submitted = false; st.players[id].len = null; st.players[id].at = null; }
        this.routes = {};
        const keys = await this.ctx.storage.list({ prefix: 'r:' });
        await this.ctx.storage.delete(Array.from(keys.keys()));
        await this.save();
        this.broadcast();
        return;
      }
      if (m.type === 'kick' && st.players[m.id]) {
        delete st.players[m.id];
        delete this.routes[m.id];
        await this.ctx.storage.delete('r:' + m.id);
        await this.save();
        this.ctx.getWebSockets().forEach((s) => { const x = s.deserializeAttachment() || {}; if (x.id === m.id) { try { s.send('{"type":"kicked"}'); s.close(1000, 'kicked'); } catch (e) {} } });
        this.broadcast();
        return;
      }
    }
  }

  async webSocketClose(ws) {
    try { ws.close(); } catch (e) {}
    this.broadcast();
  }

  async webSocketError(ws) {
    this.broadcast();
  }

  stateFor(a, online) {
    const st = this.st, reveal = st.phase === 'reveal';
    const players = Object.keys(st.players).map((id) => {
      const p = st.players[id];
      const mine = a && a.id === id;
      return {
        id, name: p.name, av: p.av, color: p.color, n: p.n || 0, submitted: p.submitted, online: online.has(id), total: p.total || 0, hist: p.hist || [],
        len: reveal || mine ? p.len : null, at: reveal ? p.at : null, edges: reveal ? p.edges : null,
        route: reveal || mine ? this.routes[id] || null : null,
        bet: reveal || mine ? (p.bet == null ? null : p.bet) : null
      };
    });
    return JSON.stringify({ type: 'state', code: st.code, phase: st.phase, step: st.step, route: st.route, players, you: (a && a.id) || null, role: (a && a.role) || null, drawStart: st.drawStart, now: Date.now(), round: st.round || 0, scored: st.scored || 0, opts: st.opts || { multi: false, limit: 0 }, jams: st.jams || [], game: st.game || { mode: 'route' }, outcome: reveal ? (st.outcome == null ? null : st.outcome) : null });
  }

  sendState(ws) {
    const online = new Set();
    this.ctx.getWebSockets().forEach((s) => { const x = s.deserializeAttachment(); if (x && x.id) online.add(x.id); });
    try { ws.send(this.stateFor(ws.deserializeAttachment() || {}, online)); } catch (e) {}
  }

  broadcast() {
    if (!this.st) return;
    const socks = this.ctx.getWebSockets(), online = new Set();
    socks.forEach((s) => { const x = s.deserializeAttachment(); if (x && x.id && s.readyState !== 3) online.add(x.id); });
    socks.forEach((s) => {
      const a = s.deserializeAttachment() || {};
      if (!a.role) return;
      try { s.send(this.stateFor(a, online)); } catch (e) {}
    });
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
    this.st = null;
    this.routes = {};
    this.ctx.getWebSockets().forEach((s) => { try { s.close(1000, 'Lobby abgelaufen'); } catch (e) {} });
  }
}
