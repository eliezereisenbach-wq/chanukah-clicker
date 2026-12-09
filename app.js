(() => {
  'use strict';

  const CFG = window.CLICKER_CONFIG || {};
  const DEFAULTS = window.DEFAULT_QUESTIONS || [];
  const CATEGORIES = ['Chanukah', 'Dates', 'Family', 'Humor'];
  const TOKEN_KEY = 'clicker.token';
  const FUNCTIONS_URL = /^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1$/.test(CFG.functionsUrl || '')
    ? CFG.functionsUrl : '';

  const $ = (sel, root = document) => root.querySelector(sel);

  // Build DOM nodes without ever parsing strings as HTML, so names and questions
  // typed by the family can never turn into markup.
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = true;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  const playerName = (p) => p.name || (p.last4 ? `Caller ••${p.last4}` : 'Private caller');
  const ranked = (players) => [...players].sort((a, b) => b.score - a.score || b.right - a.right);

  /* ------------------------------------------------------------------ */
  /* Demo backend: the same API as the server, running in this page.     */
  /* ------------------------------------------------------------------ */
  function makeDemo() {
    const LS = 'clicker.demo.v1';
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch (e) { saved = {}; }
    let nextId = 1;
    const mkQ = (q, i) => ({
      id: nextId++, pos: i, category: q.category, text: q.text, options: [...q.options],
      correct: q.correct, seconds: q.seconds == null ? null : q.seconds, draft: !!q.draft, asked: false,
      image: q.image || null,
    });
    let questions = (Array.isArray(saved.questions) ? saved.questions : DEFAULTS).map(mkQ);
    const game = Object.assign({
      title: 'Moskovitz Family Chanukah 5787', subtitle: 'Côte Saint-Luc, Montreal', phone_display: '514-555-0199',
      speed_bonus: true, default_seconds: 12,
    }, saved.game || {}, { phase: 'lobby', q_started_at: null, q_seconds: null, paused_at: null });
    let qid = null;
    let players = [{ id: 1, last4: '0000', name: 'You (keys 1–4)', online: true, bot: false }];
    let answers = [];
    const BOTS = ['Zaidy', 'Bubby', 'Tante Rivky', 'Uncle Shmuli', 'Moishy', 'Chani', null, 'The kids’ table', null];
    let botTimer = null;

    const persist = () => {
      const { title, subtitle, phone_display, speed_bonus, default_seconds } = game;
      try { localStorage.setItem(LS, JSON.stringify({
        game: { title, subtitle, phone_display, speed_bonus, default_seconds },
        questions: questions.map(({ category, text, options, correct, seconds, draft, image }) =>
          ({ category, text, options, correct, seconds, draft, image })),
      })); } catch (e) { /* storage full: pictures stay for this session only */ }
    };
    const sortQ = () => questions.sort((a, b) => a.pos - b.pos || a.id - b.id);
    const current = () => questions.find((q) => q.id === qid) || null;

    function record(pid, digit) {
      const q = current();
      if (game.phase !== 'question' || game.paused_at || !q || digit < 1 || digit > q.options.length) return;
      const total = game.q_seconds * 1000;
      const elapsed = Date.now() - game.q_started_at;
      if (elapsed > total + 1500 || answers.some((a) => a.pid === pid && a.qid === q.id)) return;
      const ms = Math.min(Math.max(elapsed, 0), total);
      const correct = q.correct === 0 ? null : digit === q.correct;
      const points = !correct ? 0 : game.speed_bonus ? 500 + Math.round(500 * (1 - ms / total)) : 1000;
      answers.push({ pid, qid: q.id, digit, ms, correct, points });
    }

    function startBots() {
      if (botTimer) return;
      botTimer = setInterval(() => {
        const n = players.filter((p) => p.bot).length;
        if (game.phase !== 'lobby' || n >= BOTS.length) return;
        players.push({
          id: players.length + 1, last4: String(1000 + Math.floor(Math.random() * 9000)),
          name: BOTS[n], online: true, bot: true,
        });
      }, 700);
    }

    function state() {
      startBots();
      const q = game.phase === 'lobby' ? null : current();
      const open = game.phase === 'question';
      const cur = q ? answers.filter((a) => a.qid === q.id) : [];
      const live = questions.filter((x) => !x.draft);
      return {
        now: Date.now(),
        game: { ...game },
        question: q && {
          id: q.id, category: q.category, text: q.text, options: q.options,
          poll: q.correct === 0, correct: open ? null : q.correct,
        },
        number: live.filter((x) => x.asked).length,
        total: live.length,
        remaining: live.filter((x) => !x.asked).length,
        counts: open ? null : [1, 2, 3, 4].map((d) => cur.filter((a) => a.digit === d).length),
        answered: cur.length,
        players: players.map((p) => {
          const mine = answers.filter((a) => a.pid === p.id);
          const a = q && q.correct === 0 ? null : cur.find((x) => x.pid === p.id); // polls are anonymous
          return {
            id: p.id, last4: p.last4, name: p.name, online: p.online,
            score: mine.reduce((s, x) => s + x.points, 0), right: mine.filter((x) => x.correct).length,
            answered: !!a, digit: open || !a ? null : a.digit,
            last_points: open || !a ? null : a.points, last_correct: open || !a ? null : a.correct,
          };
        }),
        twilio_ready: false,
        paused_at: open ? game.paused_at || null : null,
        image_id: q && q.image ? q.id : null,
        fastest: open || !q ? null : (() => {
          const best = cur.filter((x) => x.correct).sort((x, y) => x.ms - y.ms)[0];
          return best ? { id: best.pid, ms: best.ms } : null;
        })(),
        speedster: game.phase !== 'final' ? null : (() => {
          const wins = new Map();
          for (const qq of questions) {
            const best = answers.filter((x) => x.qid === qq.id && x.correct).sort((x, y) => x.ms - y.ms)[0];
            if (best) wins.set(best.pid, (wins.get(best.pid) || 0) + 1);
          }
          const top = [...wins.entries()].sort((x, y) => y[1] - x[1])[0];
          return top ? { id: top[0], wins: top[1] } : null;
        })(),
      };
    }
    const list = () => ({ questions: sortQ().map((q) => ({ ...q, options: [...q.options], image: undefined, has_image: !!q.image })) });

    const actions = {
      state,
      next() {
        if (game.phase === 'question') return state();
        const q = sortQ().find((x) => !x.draft && !x.asked);
        if (!q) { game.phase = 'final'; return state(); }
        q.asked = true; qid = q.id;
        Object.assign(game, { phase: 'question', q_started_at: Date.now(), q_seconds: Math.min(20, Math.max(10, q.seconds || game.default_seconds)) });
        for (const p of players.filter((x) => x.bot)) {
          if (Math.random() < 0.1) continue; // some people just miss it
          const digit = q.correct && Math.random() < 0.62 ? q.correct : 1 + Math.floor(Math.random() * q.options.length);
          const press = () => { if (qid !== q.id) return; if (game.paused_at) setTimeout(press, 400); else record(p.id, digit); };
          setTimeout(press, 1500 + Math.random() * (game.q_seconds - 4) * 1000);
        }
        return state();
      },
      reveal() { if (game.phase === 'question') { game.phase = 'reveal'; game.paused_at = null; } return state(); },
      pause() { if (game.phase === 'question' && !game.paused_at) game.paused_at = Date.now(); return state(); },
      resume() { if (game.paused_at) { game.q_started_at += Date.now() - game.paused_at; game.paused_at = null; } return state(); },
      final() { game.phase = 'final'; game.paused_at = null; return state(); },
      reset(b) {
        answers = []; qid = null; questions.forEach((q) => { q.asked = false; });
        Object.assign(game, { phase: 'lobby', q_started_at: null, q_seconds: null, paused_at: null });
        if (b.players) players = players.filter((p) => !p.bot);
        return state();
      },
      demo_answer(b) { record(1, b.digit); return state(); },
      player_rename(b) { const p = players.find((x) => x.id === b.id); if (p) p.name = b.name.trim() || null; return state(); },
      player_remove(b) {
        const q = game.phase !== 'lobby' && questions.find((x) => x.id === qid);
        if (q && q.correct === 0) throw new Error('Players cannot be removed while an anonymous poll is on screen');
        players = players.filter((x) => x.id !== b.id); answers = answers.filter((a) => a.pid !== b.id); return state();
      },
      player_add(b) {
        const digits = String(b.phone).replace(/\D/g, '');
        if (digits.length < 10) throw new Error('Enter the phone number with area code');
        players.push({ id: Math.max(0, ...players.map((p) => p.id)) + 1, last4: digits.slice(-4), name: b.name.trim(), online: false, bot: false });
        return state();
      },
      q_list: list,
      q_save(b) {
        const q = b.question;
        const old = questions.find((x) => x.id === q.id);
        if (old) Object.assign(old, q, { asked: old.asked });
        else questions.push({ ...q, id: nextId++, pos: Math.max(-1, ...questions.map((x) => x.pos)) + 1, asked: false });
        persist(); return list();
      },
      q_image(b) { return { image: (questions.find((x) => x.id === b.id) || {}).image || null }; },
      q_delete(b) { questions = questions.filter((x) => x.id !== b.id); persist(); return list(); },
      q_order(b) { b.ids.forEach((id, i) => { const q = questions.find((x) => x.id === id); if (q) q.pos = i; }); persist(); return list(); },
      q_seed(b) { questions = b.questions.map(mkQ); qid = null; game.phase = 'lobby'; persist(); return list(); },
      settings(b) {
        const { title, subtitle, phone_display, speed_bonus, default_seconds } = b;
        Object.assign(game, { title, subtitle, phone_display, speed_bonus, default_seconds });
        persist(); return state();
      },
    };
    return async (action, body) => {
      if (!actions[action]) throw new Error('Not available in demo mode');
      return actions[action](body || {});
    };
  }

  /* ------------------------------------------------------------------ */
  /* Live backend                                                        */
  /* ------------------------------------------------------------------ */
  let token = null;
  async function remote(action, body) {
    const res = await fetch(`${FUNCTIONS_URL}/host`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { 'x-host-token': token } : {}) },
      body: JSON.stringify({ ...(body || {}), action }),
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Server error (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /* ------------------------------------------------------------------ */
  /* App                                                                 */
  /* ------------------------------------------------------------------ */
  let api = null;        // (action, body) => Promise
  let demo = false;
  let S = null;          // latest game state
  let offset = 0;        // server clock minus this computer's clock
  let view = 'game';
  let screenKey = '';
  let R = {};            // references into the current game screen
  let pollTimer = null;
  let busy = false;
  let revealAsked = null;
  let barLit = -1;
  let introUntil = 0;
  let prevRank = new Map();

  const stage = $('#stage');
  const bar = $('#bar');
  const primaryBtn = $('#primaryBtn');

  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  async function act(action, body) {
    if (busy) return null;
    busy = true;
    try {
      const out = await api(action, body);
      if (out && out.game) { S = out; offset = S.now - Date.now(); if (view === 'game') renderGame(); else renderBar(); }
      return out;
    } catch (e) {
      if (e.status === 401 && !demo) { showAuth(true, 'Please sign in again.'); return null; }
      toast(e.message);
      return null;
    } finally { busy = false; }
  }

  // All sounds are made on the spot with the browser's synthesizer: no audio files.
  const sfx = (() => {
    let ctx = null;
    let on = localStorage.getItem('clicker.sound') !== 'off';
    const unlock = () => {
      if (!on) return;
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume();
      } catch (e) { ctx = null; }
    };
    const tone = (freq, at, dur, type = 'sine', vol = 0.18) => {
      if (!on || !ctx) return;
      const t = ctx.currentTime + at;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + dur + 0.05);
    };
    const seq = (notes, step, dur, type, vol) => notes.forEach((f, i) => tone(f, i * step, dur, type, vol));

    // Background music, synthesized live through a small studio chain: detuned pads, a filtered
    // bass, plucked notes with echo, drums, a hall reverb and a compressor on the way out.
    // Calm groove in the lobby, a heartbeat pulse during a question, and a rising, faster
    // version for the last five seconds.
    const music = { mode: 'off', out: null, send: null, echo: null, noise: null, timer: 0, step: 0, next: 0, lift: 0 };
    const N = (semi) => 146.83 * Math.pow(2, semi / 12); // semitones above D3
    function rig() {
      if (music.out) return;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
      music.out = ctx.createGain(); music.out.gain.value = 0.0001;
      music.out.connect(comp).connect(ctx.destination);
      const len = Math.floor(ctx.sampleRate * 2.6);
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.8);
      }
      const hall = ctx.createConvolver(); hall.buffer = ir;
      music.send = ctx.createGain(); music.send.gain.value = 0.55;
      music.send.connect(hall).connect(music.out);
      music.echo = ctx.createDelay(1);
      const fb = ctx.createGain(); fb.gain.value = 0.36;
      const dark = ctx.createBiquadFilter(); dark.type = 'lowpass'; dark.frequency.value = 2600;
      music.echo.connect(dark); dark.connect(fb).connect(music.echo); dark.connect(music.out);
      music.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const n = music.noise.getChannelData(0);
      for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    }
    const route = (node, wet, echo) => {
      node.connect(music.out);
      if (wet) { const w = ctx.createGain(); w.gain.value = wet; node.connect(w).connect(music.send); }
      if (echo) { const e = ctx.createGain(); e.gain.value = echo; node.connect(e).connect(music.echo); }
    };
    function synth(freq, t, dur, o) {
      const attack = o.attack || 0.008;
      const g = ctx.createGain(); const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.Q.value = o.q || 0.8;
      f.frequency.setValueAtTime(o.cut * (o.sweep || 1), t);
      f.frequency.exponentialRampToValueAtTime(o.cut, t + attack + dur * 0.6);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(o.vol, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + attack + dur);
      for (const cents of o.detune || [0]) {
        const osc = ctx.createOscillator();
        osc.type = o.type; osc.frequency.value = freq; osc.detune.value = cents;
        osc.connect(f); osc.start(t); osc.stop(t + attack + dur + 0.05);
      }
      f.connect(g); route(g, o.wet, o.echo);
    }
    const pad = (semis, t, dur, vol, cut) => semis.forEach((s) =>
      synth(N(s), t, dur, { type: 'sawtooth', vol, cut, detune: [-9, 8], attack: dur * 0.22, wet: 0.8 }));
    const bass = (semi, t, dur, vol, cut) => {
      synth(N(semi - 12), t, dur, { type: 'sawtooth', vol, cut, sweep: 3.5, q: 5 });
      synth(N(semi - 12), t, dur, { type: 'sine', vol: vol * 0.9, cut: 500 });
    };
    const pluck = (semi, t, dur, vol) => synth(N(semi), t, dur, { type: 'triangle', vol, cut: 3000, sweep: 2.5, wet: 0.5, echo: 0.55 });
    const bell = (semi, t, vol) => {
      synth(N(semi), t, 1.3, { type: 'sine', vol, cut: 9000, wet: 1, echo: 0.3 });
      synth(N(semi) * 2.76, t, 0.45, { type: 'sine', vol: vol * 0.25, cut: 9000, wet: 1 });
    };
    function drum(kind, t, vol) {
      const g = ctx.createGain();
      if (kind === 'kick' || kind === 'timp') {
        const o = ctx.createOscillator(); const long = kind === 'timp';
        o.frequency.setValueAtTime(long ? 104 : 150, t);
        o.frequency.exponentialRampToValueAtTime(long ? 73.4 : 44, t + (long ? 0.35 : 0.12));
        g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + (long ? 1.1 : 0.26));
        o.connect(g); o.start(t); o.stop(t + (long ? 1.2 : 0.3));
        route(g, long ? 0.9 : 0);
        return;
      }
      const s = ctx.createBufferSource(); const f = ctx.createBiquadFilter();
      s.buffer = music.noise;
      const dur = kind === 'snare' ? 0.17 : kind === 'tick' ? 0.03 : 0.045;
      if (kind === 'snare') { f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 0.7; }
      else { f.type = 'highpass'; f.frequency.value = kind === 'tick' ? 4200 : 7500; }
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g); s.start(t, Math.random() * 0.5, dur + 0.02);
      route(g, kind === 'snare' ? 0.5 : kind === 'tick' ? 0.35 : 0);
      if (kind === 'snare') synth(196, t, 0.09, { type: 'triangle', vol: vol * 0.5, cut: 1200 });
    }
    // Lobby: Dm - Bb - F - C, a bell tune over a soft groove.
    const L_CHORD = [[0, 3, 7], [-4, 0, 3], [3, 7, 12], [-2, 2, 5]];
    const L_ROOT = [0, 8, 3, 10];
    const L_TUNE = [[19, 0, 15, 12, 0, 15, 17, 0], [15, 0, 12, 10, 0, 12, 15, 0], [19, 0, 22, 24, 0, 22, 19, 0], [17, 0, 14, 10, 0, 14, 17, 19]];
    // Question: Dm - Bb - Gm - A, the bar that always wants to resolve and never gets to.
    const T_CHORD = [[12, 15, 19], [8, 12, 15], [7, 10, 14], [7, 11, 16]];
    const T_ROOT = [0, 8, 5, 7];
    const T_ARP = [[12, 19, 24, 19], [12, 20, 24, 20], [14, 19, 22, 19], [13, 19, 23, 19]];
    function schedule() {
      if (!ctx || music.mode === 'off') return;
      const m = music.mode;
      const stepLen = m === 'lobby' ? 0.15 : m === 'hurry' ? 0.1 : 0.125; // one sixteenth note
      if (music.next < ctx.currentTime) music.next = ctx.currentTime + 0.06;
      while (music.next < ctx.currentTime + 0.3) {
        const s = music.step % 64; const t = music.next; const bar = Math.floor(s / 16); const b = s % 16;
        if (m === 'lobby') {
          if (b === 0) pad(L_CHORD[bar].map((x) => x + 12), t, stepLen * 17, 0.028, 1500);
          if (b === 0 || b === 6 || b === 8 || b === 14) bass(L_ROOT[bar] + (b === 14 ? 12 : 0), t, stepLen * (b === 0 ? 5 : 2), 0.16, 380);
          if (b % 2 === 0 && L_TUNE[bar][b / 2]) bell(L_TUNE[bar][b / 2] + 12, t, 0.06);
          if (b === 0 || b === 10) drum('kick', t, 0.5);
          if (b === 4 || b === 12) drum('snare', t, 0.07);
          if (b % 2 === 0) drum('hat', t, b % 4 === 2 ? 0.05 : 0.025);
        } else {
          const hurry = m === 'hurry';
          if (hurry && b === 0 && music.step > 0) music.lift = Math.min(music.lift + 1, 6);
          const up = music.lift;
          if (b === 0) pad(T_CHORD[bar].map((x) => x + up), t, stepLen * 17, hurry ? 0.04 : 0.032, hurry ? 2600 : 1100 + bar * 250);
          if (hurry ? true : b % 2 === 0) bass(T_ROOT[bar] + up + ((hurry ? b % 4 === 2 : b === 14) ? 12 : 0), t, stepLen * 1.6, b % 4 === 0 ? 0.24 : 0.17, hurry ? 900 : 520);
          pluck(T_ARP[bar][b % 4] + up + (hurry ? 12 : 0), t, stepLen * 1.5, b % 4 === 0 ? 0.05 : 0.03);
          if (hurry ? b % 4 === 0 : (b === 0 || b === 3 || b === 8 || b === 11)) drum('kick', t, b % 8 === 0 ? 0.75 : 0.5); // a heartbeat
          if (hurry) drum('snare', t, 0.03 + (b / 16) * 0.13); // a roll that swells through each bar
          else if (b === 4 || b === 12) drum('snare', t, 0.11);
          drum(b % 4 === 0 ? 'tick' : 'hat', t, b % 4 === 0 ? 0.11 : 0.035); // the clock
          if (b === 0 && (hurry || bar % 2 === 0)) drum('timp', t, hurry ? 0.5 : 0.4);
        }
        music.step++; music.next += stepLen;
      }
    }
    function setMusic(mode) {
      if (!on || !ctx || ctx.state !== 'running') mode = 'off';
      if (mode === music.mode) return;
      const was = music.mode; music.mode = mode;
      if (mode === 'off') {
        clearInterval(music.timer); music.timer = 0;
        if (music.out) music.out.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15);
        return;
      }
      rig();
      music.echo.delayTime.setTargetAtTime((mode === 'lobby' ? 0.15 : mode === 'hurry' ? 0.1 : 0.125) * 3, ctx.currentTime, 0.05);
      music.out.gain.setTargetAtTime(mode === 'lobby' ? 0.6 : 0.85, ctx.currentTime, 0.25);
      if (mode !== 'hurry') music.lift = 0;
      if (!(was === 'tense' && mode === 'hurry')) { music.step = 0; music.next = 0; }
      else music.step = Math.ceil(music.step / 16) * 16; // the fast part starts on a bar line
      if (!music.timer) music.timer = setInterval(schedule, 50);
      schedule();
    }
    return {
      music: setMusic,
      unlock,
      get on() { return on; },
      toggle() { on = !on; localStorage.setItem('clicker.sound', on ? 'on' : 'off'); if (on) unlock(); else setMusic('off'); return on; },
      join: () => seq([660, 990], 0.09, 0.16, 'sine', 0.14),
      lock: () => tone(1175, 0, 0.12, 'triangle', 0.12),
      count: () => tone(440, 0, 0.18, 'square', 0.08),
      go: () => seq([523, 784, 1047], 0.07, 0.25, 'triangle', 0.16),
      tick: () => tone(1320, 0, 0.06, 'square', 0.05),
      reveal: () => seq([523, 659, 784, 1047], 0.1, 0.45, 'triangle', 0.18),
      miss: () => seq([330, 262, 196], 0.18, 0.4, 'sawtooth', 0.09),
      drum: () => { for (let i = 0; i < 14; i++) tone(110 + (i % 2) * 20, i * 0.07, 0.07, 'square', 0.07); tone(784, 1.0, 0.5, 'triangle', 0.16); },
      fanfare: () => { seq([523, 523, 523, 784, 659, 784, 1047], 0.16, 0.5, 'triangle', 0.2); seq([262, 330, 392, 523], 0.16, 0.9, 'sine', 0.1); },
    };
  })();

  const AVATARS = ['🕎', '🍩', '🥔', '🪙', '🕯️', '🎁', '⭐', '🔥', '🎶', '🧡', '🫖', '🎈'];
  const avatar = (p) => AVATARS[p.id % AVATARS.length];
  const ava = (p) => h('span', { class: 'ava', 'aria-hidden': 'true' }, avatar(p));
  const dreidel = () => h('div', { class: 'dreidel', 'aria-hidden': 'true' },
    h('div', { class: 'd-tilt' }, h('div', { class: 'd-spin' },
      ...[0, 1, 2, 3].map((n) => h('i', { class: 'd-handle n' + n })),
      h('i', { class: 'd-top' }),
      ...['נ', 'ג', 'ה', 'ש'].map((c, n) => h('i', { class: 'd-side n' + n }, c)),
      ...[0, 1, 2, 3].map((n) => h('i', { class: 'd-point n' + n })))));

  const NIGHT = 5; // the party is on the fifth night: five candles and the shamash are lit
  function menorah(lit, big) {
    // Candle 1 is on the right; new candles are added leftwards.
    const el = h('div', { class: `menorah${big ? ' menorah-big' : ''}`, role: 'img', 'aria-label': `Menorah with ${lit} of 8 candles lit` });
    for (let i = 0; i < 9; i++) {
      const isShamash = i === 4;
      const n = i < 4 ? 8 - i : 9 - i; // candle number, counting from the right
      el.append(h('span', { class: `candle${isShamash ? ' shamash lit' : n <= lit ? ' lit' : ''}` }, h('i', { class: 'flame' })));
    }
    return el;
  }

  /* ----- header ----- */
  function primaryLabel() {
    if (!S) return ['…', true];
    const p = S.game.phase;
    if (p === 'lobby') return S.total ? ['Start the game ▶', false] : ['Add questions first', true];
    if (p === 'question') return ['Show the answer', false];
    if (p === 'reveal') return S.remaining ? ['Next question ▶', false] : ['Show the winners 🏆', false];
    return ['New game', false];
  }
  function primaryAction() {
    if (!S || view !== 'game') return;
    const p = S.game.phase;
    if (introUntil) return;
    if (p === 'lobby' && S.total) startIntro();
    else if (p === 'question') act('reveal');
    else if (p === 'reveal') { if (S.remaining) startIntro(); else act('final'); }
    else if (p === 'final' && confirm('Start a new game? Scores go back to zero.')) act('reset', { players: false });
  }
  // Three seconds of "phones ready" with a spinning dreidel, then the question opens.
  function startIntro() {
    sfx.unlock();
    introUntil = Date.now() + 3200;
    R = { num: h('span', { class: 'intro-count' }, '3'), n: 0 };
    screenKey = 'intro';
    showScreen(h('section', { class: 'screen intro' },
      h('span', { class: 'ghost-num', 'aria-hidden': 'true' }, String(S.number + 1).padStart(2, '0')),
      h('p', { class: 'intro-label' }, `Question ${S.number + 1} of ${S.total}`),
      h('div', { class: 'intro-stage' }, dreidel(), R.num),
      h('p', { class: 'intro-how' }, 'Phones ready…')));
    renderBar();
    setTimeout(async () => {
      introUntil = 0; screenKey = '';
      sfx.go();
      await act('next');
      renderGame();
    }, 3200);
  }

  function renderBar() {
    if (!S) return;
    $('#barTitle').textContent = S.game.title;
    document.title = S.game.title;
    const lit = NIGHT;
    if (lit !== barLit) { barLit = lit; $('#barMenorah').replaceChildren(menorah(lit, false)); }
    for (const t of bar.querySelectorAll('.tab')) t.setAttribute('aria-current', t.dataset.view === view ? 'page' : 'false');
    const [label, disabled] = primaryLabel();
    primaryBtn.textContent = label;
    primaryBtn.disabled = disabled;
    primaryBtn.hidden = view !== 'game';
    const pauseBtn = $('#pauseBtn');
    pauseBtn.hidden = !(view === 'game' && S.game.phase === 'question' && !introUntil);
    pauseBtn.textContent = paused() ? '▶ Resume' : '⏸ Pause';
    pauseBtn.setAttribute('aria-pressed', String(paused()));
  }

  /* ----- game screens ----- */
  const knownCallers = new Set();
  function chips(players, withAnswered) {
    const box = h('div', { class: 'chips' });
    for (const p of players) {
      const fresh = !knownCallers.has(p.id); knownCallers.add(p.id);
      box.append(h('button', {
        type: 'button', title: 'Click to set the name',
        class: `chip${fresh ? ' new' : ''}${p.online ? '' : ' off'}${withAnswered && p.answered ? ' done' : ''}`,
        onclick: () => renamePlayer(p),
      }, ava(p), playerName(p)));
    }
    return box;
  }
  const chipSig = (players, withAnswered) =>
    players.map((p) => `${p.id}|${p.name}|${p.online}|${withAnswered && p.answered}`).join(';');

  async function renamePlayer(p) {
    const name = prompt(`Name for ${playerName(p)}:`, p.name || '');
    if (name != null) await act('player_rename', { id: p.id, name: name.slice(0, 40) });
  }

  function buildLobby() {
    R.title = h('h1', { class: 'hero-title' });
    R.sub = h('p', { class: 'hero-sub' });
    R.phone = h('p', { class: 'phone' });
    R.count = h('p', { class: 'count' });
    R.chips = h('div');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
    return h('section', { class: 'screen lobby' },
      h('div', { class: 'lobby-top' },
        h('div', { class: 'lobby-main' },
          menorah(NIGHT, true), R.title, R.sub,
          h('div', { class: 'callbox' },
            h('p', { class: 'callbox-label' }, 'Call this number to play'),
            R.phone,
            h('p', { class: 'callbox-how' }, 'Stay on the line. When a question comes up, press 1, 2, 3 or 4.'))),
        h('div', { class: 'keypad-wrap' },
          h('div', { class: 'keypad', role: 'img', 'aria-label': 'Phone keypad with keys 1 to 4 lit up' },
            keys.map((k) => h('span', { class: `key${k >= '1' && k <= '4' ? ` k${k}` : ''}` }, k))),
          h('p', { class: 'keypad-caption' }, 'Your phone is the clicker'))),
      R.count, R.chips);
  }
  function updateLobby() {
    R.title.textContent = S.game.title;
    R.sub.textContent = S.game.subtitle;
    R.phone.textContent = S.game.phone_display || 'Add the phone number in Settings';
    const on = S.players.filter((p) => p.online).length;
    R.count.textContent = on ? `${on} on the line` : 'Waiting for the first caller…';
    if (R.seen != null && S.players.length > R.seen) sfx.join();
    R.seen = S.players.length;
    const sig = chipSig(S.players, false);
    if (sig !== R.sig) { R.sig = sig; R.chips.replaceChildren(chips(S.players, false)); }
  }

  // Pictures are fetched once per question and kept, not sent with every screen refresh.
  const images = new Map();
  function loadImage(id) {
    if (!images.has(id)) {
      images.set(id, api('q_image', { id }).then((o) => o.image || null).catch(() => { images.delete(id); return null; }));
    }
    return images.get(id);
  }
  function questionBody(q, cls) {
    const title = h('h1', { class: cls }, q.text);
    if (S.image_id !== q.id) return title;
    const img = h('img', { class: 'q-img', alt: '' });
    loadImage(q.id).then((src) => { if (src) img.src = src; else img.remove(); });
    return h('div', { class: 'q-row' }, img, title);
  }
  // Shrink a photo in the browser so it loads fast on the night.
  async function shrinkImage(file) {
    const bmp = await createImageBitmap(file);
    let out = '';
    for (const [max, quality] of [[1280, 0.82], [1024, 0.8], [800, 0.78], [640, 0.72], [480, 0.65]]) {
      const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      out = canvas.toDataURL('image/jpeg', quality);
      if (out.length <= 250000) break;
    }
    if (out.length > 250000) throw new Error('too big');
    return out;
  }

  function optionTiles(q, counts) {
    const total = counts ? counts.reduce((a, b) => a + b, 0) : 0;
    return h('ol', { class: `options n${q.options.length}${counts ? ' revealed' : ''}` }, q.options.map((text, i) => {
      const right = counts && !q.poll && q.correct === i + 1;
      const li = h('li', { class: `opt opt${i + 1}${right ? ' right' : ''}${counts && !q.poll && !right ? ' wrong' : ''}` },
        h('span', { class: 'opt-key' }, i + 1),
        h('span', { class: 'opt-text' }, text));
      if (counts) {
        const meter = h('span', { class: 'opt-meter' });
        meter.style.setProperty('--share', total ? counts[i] / total : 0);
        li.append(h('span', { class: 'opt-count' }, right ? `✓ ${counts[i]}` : counts[i]), meter);
      }
      return li;
    }));
  }
  const questionHead = () => h('p', { class: 'q-meta' },
    h('span', { class: 'cat' }, S.question.category), `Question ${S.number} of ${S.total}`,
    S.question.poll ? h('span', { class: 'cat cat-fun' }, 'Anonymous – nobody can see who answered') : null);

  function buildQuestion() {
    const q = S.question;
    R.secs = h('span', { class: 'timer-secs' });
    R.fill = h('span', { class: 'timer-fill' });
    R.answered = h('p', { class: 'count' });
    R.chips = h('div');
    return h('section', { class: 'screen question' },
      h('span', { class: 'ghost-num', 'aria-hidden': 'true' }, String(S.number).padStart(2, '0')),
      questionHead(),
      questionBody(q, 'q-text'),
      R.timer = h('div', { class: 'timer' }, h('span', { class: 'timer-track' }, R.fill), R.secs),
      optionTiles(q, null),
      R.answered, R.chips);
  }
  function updateQuestion() {
    const on = S.players.filter((p) => p.online || p.answered).length;
    R.answered.textContent = `${S.answered} of ${on} answered`;
    if (S.answered > (R.locked || 0)) sfx.lock();
    R.locked = S.answered;
    const sig = chipSig(S.players, true);
    if (sig !== R.sig) { R.sig = sig; R.chips.replaceChildren(chips(S.players.filter((p) => p.online || p.answered), true)); }
    // Everyone is in: no need to wait out the clock.
    if (on > 0 && S.answered >= on) autoReveal(900);
  }
  function autoReveal(delay) {
    const id = S.question && S.question.id;
    if (!id || revealAsked === id) return;
    revealAsked = id;
    setTimeout(() => {
      if (!S || S.game.phase !== 'question' || S.question.id !== id) return;
      if (paused()) revealAsked = null; // the host paused meanwhile: wait, and ask again after Resume
      else act('reveal');
    }, delay);
  }
  const clock = () => (S && S.paused_at) || Date.now() + offset;
  const paused = () => !!(S && S.game.phase === 'question' && S.paused_at);
  function togglePause() {
    if (!S || view !== 'game' || S.game.phase !== 'question' || introUntil) return;
    act(paused() ? 'resume' : 'pause');
  }
  function frame() {
    if (introUntil && R.num) {
      const n = Math.min(3, Math.max(1, Math.ceil((introUntil - Date.now() - 200) / 1000)));
      if (n !== R.n) { R.n = n; R.num.textContent = n; R.num.classList.remove('beat'); void R.num.offsetWidth; R.num.classList.add('beat'); sfx.count(); }
    }
    if (view === 'game' && S && S.game.phase === 'question' && R.fill) {
      const total = S.game.q_seconds * 1000;
      const left = Math.max(0, total - (clock() - S.game.q_started_at));
      R.timer.style.setProperty('--left', left / total);
      R.secs.textContent = Math.ceil(left / 1000);
      R.fill.classList.toggle('hurry', left < 5000);
      const sec = Math.ceil(left / 1000);
      if (sec <= 5 && sec > 0 && sec !== R.tick) { R.tick = sec; sfx.tick(); R.secs.classList.remove('beat'); void R.secs.offsetWidth; R.secs.classList.add('beat'); }
      if (left <= 0) autoReveal(1600); // let the last presses travel through the phone network
    }
    let mood = 'off';
    if (view === 'game' && S) {
      const p = S.game.phase;
      if (introUntil) mood = 'tense';
      else if (p === 'lobby') mood = 'lobby';
      else if (p === 'question') mood = paused() ? 'off' : S.game.q_seconds * 1000 - (clock() - S.game.q_started_at) < 5000 ? 'hurry' : 'tense';
    }
    sfx.music(mood);
    stage.classList.toggle('panic', mood === 'hurry');
    stage.classList.toggle('paused', view === 'game' && paused());
    requestAnimationFrame(frame);
  }

  function leaderboard(limit, live, skip = 0) {
    const rows = ranked(S.players).filter((p) => p.score > 0 || p.online).slice(skip, limit);
    if (!rows.length) return skip ? null : h('p', { class: 'muted' }, 'No points yet.');
    return h('ol', { class: 'board' }, rows.map((p, i) => {
      const rank = skip + i + 1;
      const before = prevRank.get(p.id);
      const move = live && before ? before - rank : 0;
      const score = h('span', { class: 'score' }, p.score.toLocaleString('en-CA'));
      if (live && p.last_points) countUp(score, p.score - p.last_points, p.score);
      const li = h('li', { class: rank === 1 ? 'top1' : '' },
        h('span', { class: 'rank' }, rank), ava(p),
        h('span', { class: 'who' }, playerName(p)),
        live && S.fastest && S.fastest.id === p.id ? h('span', { class: 'bolt', title: 'Fastest right answer' }, '⚡') : null,
        move ? h('span', { class: move > 0 ? 'move up' : 'move down' }, `${move > 0 ? '▲' : '▼'}${Math.abs(move)}`) : null,
        live && p.last_points ? h('span', { class: 'delta' }, `+${p.last_points}`) : null,
        score);
      li.style.setProperty('--i', i);
      return li;
    }));
  }
  function countUp(el, from, to) {
    const t0 = performance.now() + 600;
    el.textContent = from.toLocaleString('en-CA');
    const step = (t) => {
      const k = Math.min(1, Math.max(0, (t - t0) / 900));
      el.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3)).toLocaleString('en-CA');
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function burst(count, cls) {
    const colors = ['#ffd27a', '#ff9d2e', '#9dbcff', '#6fe3ba', '#ffa3cf', '#fff7e4'];
    const box = h('div', { class: cls, 'aria-hidden': 'true' });
    for (let i = 0; i < count; i++) {
      const bit = h('i');
      bit.style.setProperty('--x', `${Math.random() * 100}%`);
      bit.style.setProperty('--c', colors[i % colors.length]);
      bit.style.setProperty('--s', `${1 + Math.random() * 1.6}vh`);
      bit.style.setProperty('--d', `${1.6 + Math.random() * 1.8}s`);
      bit.style.setProperty('--w', `${Math.random() * 0.5}s`);
      bit.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
      box.append(bit);
    }
    return box;
  }

  function buildReveal() {
    const q = S.question;
    const rightCount = S.players.filter((p) => p.last_correct).length;
    const line = q.poll ? 'The family has spoken. Nobody can see who chose what.'
      : !S.answered ? 'Nobody answered that one!'
      : rightCount === 0 ? 'Oy. Nobody got it.'
      : rightCount === S.answered ? 'Everybody got it!'
      : `${rightCount} of ${S.answered} got it right`;
    const quick = S.fastest && S.players.find((p) => p.id === S.fastest.id);
    const board = leaderboard(8, !q.poll);
    prevRank = new Map(ranked(S.players).filter((p) => p.score > 0 || p.online).map((p, i) => [p.id, i + 1]));
    if (q.poll || rightCount) sfx.reveal(); else sfx.miss();
    return h('section', { class: 'screen reveal' },
      rightCount ? burst(46, 'confetti') : null,
      h('div', { class: 'reveal-main' },
        questionHead(),
        questionBody(q, 'q-text q-text-small'),
        optionTiles(q, S.counts || [0, 0, 0, 0]),
        h('p', { class: 'count verdict' }, line),
        quick ? h('p', { class: 'fastest' },
          h('span', { class: 'bolt', 'aria-hidden': 'true' }, '⚡'),
          `Fastest: ${playerName(quick)}`,
          h('span', { class: 'fastest-time' }, `${(S.fastest.ms / 1000).toFixed(1)} seconds`)) : null),
      h('aside', { class: 'reveal-side' },
        h('h2', null, 'Leaderboard'),
        board));
  }

  function buildFinal() {
    const top = ranked(S.players).filter((p) => p.score > 0).slice(0, 3);
    const medals = ['🥇', '🥈', '🥉'];
    const places = top.map((p, i) => h('li', { class: `place place${i + 1}` },
      h('span', { class: 'medal', 'aria-hidden': 'true' }, medals[i]),
      h('span', { class: 'place-ava', 'aria-hidden': 'true' }, avatar(p)),
      h('span', { class: 'place-name' }, playerName(p)),
      h('span', { class: 'place-score' }, `${p.score.toLocaleString('en-CA')} points`)));
    const title = h('h1', { class: 'hero-title' }, top.length ? 'And the Chanukah gelt goes to…' : 'Game over');
    const gelt = h('div', { class: 'gelt', 'aria-hidden': 'true' });
    for (let i = 0; top.length && i < 30; i++) {
      const coin = h('i', { class: 'coin' });
      coin.style.setProperty('--x', `${Math.random() * 100}%`);
      coin.style.setProperty('--s', `${2 + Math.random() * 2.5}vh`);
      coin.style.setProperty('--d', `${4 + Math.random() * 5}s`);
      coin.style.setProperty('--w', `${-Math.random() * 9}s`);
      gelt.append(coin);
    }
    const speedy = S.speedster && S.players.find((p) => p.id === S.speedster.id);
    const section = h('section', { class: `screen final${top.length ? '' : ' won'}` },
      gelt, menorah(NIGHT, true), title,
      h('ol', { class: 'podium' }, places),
      speedy ? h('p', { class: 'fastest award' },
        h('span', { class: 'bolt', 'aria-hidden': 'true' }, '⚡'),
        `Fastest fingers: ${playerName(speedy)}`,
        h('span', { class: 'fastest-time' }, `first with the right answer ${S.speedster.wins} ${S.speedster.wins === 1 ? 'time' : 'times'}`)) : null,
      h('div', { class: 'final-rest' }, leaderboard(13, false, top.length)));
    // Third place first, the winner last, each with a drum roll.
    const key = screenKey;
    [2, 1, 0].filter((i) => places[i]).forEach((idx, n) => {
      setTimeout(() => {
        if (screenKey !== key) return;
        if (idx === 0) {
          places[idx].classList.add('show');
          section.classList.add('won');
          title.textContent = 'A freilichen Chanukah!';
          sfx.fanfare();
        } else {
          sfx.drum();
          setTimeout(() => places[idx].classList.add('show'), 950);
        }
      }, 700 + n * 2300);
    });
    return section;
  }

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  function showScreen(node) {
    const swap = () => stage.replaceChildren(node);
    if (document.startViewTransition && !calm.matches && !document.hidden) {
      try { document.startViewTransition(swap); return; } catch (e) { /* fall through */ }
    }
    swap();
  }
  function renderGame() {
    renderBar();
    if (!S || view !== 'game' || introUntil) return;
    const phase = S.game.phase;
    const key = `${phase}:${S.question ? S.question.id : ''}`;
    if (key !== screenKey) {
      screenKey = key; R = {};
      const build = { lobby: buildLobby, question: buildQuestion, reveal: buildReveal, final: buildFinal }[phase];
      showScreen(build());
    }
    if (phase === 'lobby') updateLobby();
    else if (phase === 'question') updateQuestion();
  }

  /* ----- questions editor ----- */
  let QL = [];
  let editing = null;
  let bulkOpen = false;

  function field(label, control, hint) {
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint ? h('span', { class: 'hint' }, hint) : null);
  }

  async function openQuestions() {
    const out = await act('q_list');
    if (out) QL = out.questions;
    renderQuestions();
  }
  function renderQuestions() {
    const live = QL.filter((q) => !q.draft).length;
    const drafts = QL.length - live;
    const listEl = h('ol', { class: 'qlist' }, QL.map((q, i) => h('li', { class: editing && editing.id === q.id ? 'sel' : '' },
      h('button', { type: 'button', class: 'qrow', onclick: () => { editing = structuredClone(q); renderQuestions(); } },
        h('span', { class: 'qrow-n' }, i + 1),
        h('span', { class: `cat cat-${q.category.toLowerCase()}` }, q.category),
        h('span', { class: 'qrow-text' }, q.text),
        q.has_image ? h('span', { class: 'cat cat-pic' }, 'Picture') : null,
        q.draft ? h('span', { class: 'cat cat-draft' }, 'Fill me in') : null,
        q.correct === 0 && !q.draft ? h('span', { class: 'cat cat-fun' }, 'Poll') : null),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Move up', disabled: i === 0, onclick: () => moveQuestion(i, -1) }, '↑'),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Move down', disabled: i === QL.length - 1, onclick: () => moveQuestion(i, 1) }, '↓'))));

    stage.replaceChildren(h('section', { class: 'screen admin' },
      h('div', { class: 'admin-head' },
        h('div', null,
          h('h1', null, 'Questions'),
          h('p', { class: 'muted' }, `${live} ready to play` + (drafts ? ` · ${drafts} family templates still to fill in (skipped until you do)` : ''))),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'ghost', onclick: seedQuestions }, QL.length ? 'Restore starter questions' : 'Load starter questions'),
          h('button', { type: 'button', class: 'ghost', onclick: () => { bulkOpen = !bulkOpen; renderQuestions(); } }, 'Add many at once'),
          h('button', { type: 'button', class: 'primary', onclick: () => { editing = { category: 'Family', text: '', options: ['', '', '', ''], correct: 1, seconds: null, draft: false }; renderQuestions(); } }, '+ Add a question'))),
      bulkOpen ? bulkForm() : null,
      h('div', { class: 'admin-cols' },
        QL.length ? listEl : h('p', { class: 'muted' }, 'No questions yet. Load the starter questions to begin.'),
        editing ? questionForm() : h('p', { class: 'muted editor-empty' }, 'Pick a question to edit it.'))));
  }
  function questionForm() {
    const q = editing;
    const text = h('textarea', { rows: 3, maxlength: 300, value: q.text });
    const cat = h('select', null, CATEGORIES.map((c) => h('option', { value: c, selected: c === q.category }, c)));
    const opts = [0, 1, 2, 3].map((i) => h('input', { type: 'text', maxlength: 120, value: q.options[i] || '', placeholder: i > 1 ? 'Optional' : '' }));
    const radios = [1, 2, 3, 4, 0].map((n) => h('input', { type: 'radio', name: 'correct', value: n, checked: q.correct === n }));
    const secs = h('input', { type: 'number', min: 10, max: 20, value: q.seconds == null ? '' : q.seconds, placeholder: 'Default' });
    const draft = h('input', { type: 'checkbox', checked: q.draft });
    let image; // undefined = leave as is, null = remove, text = new picture
    const preview = h('img', { class: 'editor-img', alt: 'Picture for this question', hidden: true });
    const removeBtn = h('button', { type: 'button', class: 'ghost small', hidden: true,
      onclick: () => { image = null; file.value = ''; showPic(null); } }, 'Remove picture');
    const showPic = (src) => { preview.hidden = !src; removeBtn.hidden = !src; if (src) preview.src = src; };
    const file = h('input', { type: 'file', accept: 'image/*', onchange: async () => {
      if (!file.files[0]) return;
      try { image = await shrinkImage(file.files[0]); showPic(image); }
      catch (e) { file.value = ''; toast('That picture could not be used. Try a JPG or PNG photo.'); }
    } });
    if (q.id && q.has_image) loadImage(q.id).then((src) => { if (image === undefined) showPic(src); });

    const save = async () => {
      const options = opts.map((o) => o.value.trim());
      while (options.length > 2 && !options[options.length - 1]) options.pop();
      const picked = radios.find((r) => r.checked);
      const correct = Number(picked ? picked.value : 1);
      if (!text.value.trim()) return toast('Type the question first.');
      if (options.some((o) => !o)) return toast('Fill in the answers in order, with no gaps.');
      if (correct > options.length) return toast('The right answer is an empty box.');
      const out = await act('q_save', { question: {
        id: q.id, category: cat.value, text: text.value.trim(), options, correct,
        seconds: secs.value ? Math.min(20, Math.max(10, Math.round(Number(secs.value)))) : null, draft: draft.checked,
        ...(image !== undefined ? { image } : {}),
      } });
      if (out && q.id) images.delete(q.id);
      if (out) { QL = out.questions; editing = null; renderQuestions(); toast('Saved.'); }
    };
    const del = async () => {
      if (!confirm('Delete this question?')) return;
      const out = await act('q_delete', { id: q.id });
      if (out) { QL = out.questions; editing = null; renderQuestions(); }
    };

    return h('form', { class: 'editor', onsubmit: (e) => { e.preventDefault(); save(); } },
      h('h2', null, q.id ? 'Edit question' : 'New question'),
      field('Category', cat),
      field('Question', text),
      field('Picture (optional)', file, 'For questions like "When was this?" or "Whose wedding is this?". It shows big on the screen next to the question.'),
      preview, h('div', { class: 'row' }, removeBtn),
      h('fieldset', null,
        h('legend', null, 'Answers – mark the right one'),
        opts.map((o, i) => h('div', { class: 'answer-row' },
          h('label', { class: 'radio' }, radios[i], h('span', { class: `opt-key opt${i + 1}` }, i + 1)), o)),
        h('label', { class: 'radio poll-row' }, radios[4], 'No right answer – an anonymous poll (no points, and nobody sees who chose what)')),
      field('Seconds to answer (10 to 20)', secs, 'Leave empty to use the default from Settings.'),
      h('label', { class: 'radio' }, draft, 'Not ready yet – skip this question in the game'),
      h('div', { class: 'row' },
        h('button', { type: 'submit', class: 'primary' }, 'Save'),
        h('button', { type: 'button', class: 'ghost', onclick: () => { editing = null; renderQuestions(); } }, 'Cancel'),
        q.id ? h('button', { type: 'button', class: 'danger', onclick: del }, 'Delete') : null));
  }
  async function moveQuestion(i, dir) {
    const ids = QL.map((q) => q.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    const out = await act('q_order', { ids });
    if (out) { QL = out.questions; renderQuestions(); }
  }
  async function seedQuestions() {
    if (QL.length && !confirm('Replace ALL questions with the starter list? Your edits will be lost.')) return;
    const out = await act('q_seed', { questions: starterQuestions() });
    if (out) { QL = out.questions; editing = null; renderQuestions(); toast('Starter questions loaded.'); }
  }
  function starterQuestions() {
    return DEFAULTS.map(({ category, text, options, correct, seconds, draft }) =>
      ({ category, text, options, correct, seconds: seconds == null ? null : Math.min(20, Math.max(10, seconds)), draft: !!draft }));
  }

  /* Add many questions at once: one per line, pasted from a document or a spreadsheet.
     Question | Answer | *Right answer | Answer | Answer     (the star marks the right one)
     A last column holding just a number 1-4 also works; with neither, it is a poll. */
  function parseBulk(textValue, category) {
    const good = [];
    const bad = [];
    textValue.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      let parts = line.split(line.includes('\t') ? '\t' : '|').map((s) => s.trim());
      while (parts.length && !parts[parts.length - 1]) parts.pop();
      let correct = 0;
      if (parts.length >= 4 && /^[0-4]$/.test(parts[parts.length - 1])) correct = Number(parts.pop());
      const [text, ...options] = parts;
      const star = options.findIndex((o) => o.startsWith('*'));
      if (star >= 0) { options[star] = options[star].slice(1).trim(); correct = star + 1; }
      if (!text || text.length > 300 || options.length < 2 || options.length > 4 ||
          options.some((o) => !o || o.length > 120) || correct > options.length) {
        bad.push(i + 1);
      } else {
        good.push({ category, text, options, correct, seconds: null, draft: false });
      }
    });
    return { good, bad };
  }
  function bulkForm() {
    const cat = h('select', null, CATEGORIES.map((c) => h('option', { value: c, selected: c === 'Family' }, c)));
    const box = h('textarea', { rows: 9, spellcheck: 'false',
      placeholder: 'Who is the oldest grandchild? | Moishy | *Chani | Yossi | Devorah\nWho makes the best latkes? | Bubby | Tante Rivky | Zaidy (he thinks)' });
    const add = async () => {
      const { good, bad } = parseBulk(box.value, cat.value);
      if (bad.length) return toast(`Check line ${bad.slice(0, 5).join(', ')}: each line needs a question and 2 to 4 answers.`);
      if (!good.length) return toast('Paste at least one line.');
      if (good.length > 100) return toast('Add up to 100 questions at a time.');
      let added = 0;
      for (const question of good) {
        const out = await act('q_save', { question });
        if (!out) break;
        QL = out.questions; added++;
      }
      if (added === good.length) { bulkOpen = false; toast(`${added} questions added.`); }
      renderQuestions();
    };
    return h('form', { class: 'card bulk', onsubmit: (e) => { e.preventDefault(); add(); } },
      h('h2', null, 'Add many questions at once'),
      h('p', { class: 'hint' }, 'One question per line: the question, then 2 to 4 answers, separated by | (or paste rows straight from Excel or Google Sheets). Put a * in front of the right answer. No star means an anonymous poll: no points, and nobody sees who chose what.'),
      field('Category for all of these', cat),
      field('Questions', box),
      h('div', { class: 'row' },
        h('button', { type: 'submit', class: 'primary' }, 'Add these questions'),
        h('button', { type: 'button', class: 'ghost', onclick: () => { bulkOpen = false; renderQuestions(); } }, 'Cancel')));
  }

  /* ----- players ----- */
  async function openPlayers() { await act('state'); renderPlayers(); }
  function renderPlayers() {
    if (!S) return;
    const phone = h('input', { type: 'tel', placeholder: '514-555-0123', maxlength: 20, autocomplete: 'off' });
    const name = h('input', { type: 'text', placeholder: 'Zaidy', maxlength: 40 });
    stage.replaceChildren(h('section', { class: 'screen admin' },
      h('div', { class: 'admin-head' }, h('div', null,
        h('h1', null, 'Players'),
        h('p', { class: 'muted' }, 'Each phone call is one player (or one table sharing a phone). Add phones ahead of time so names show up the moment people call.'))),
      h('form', { class: 'row add-player', onsubmit: async (e) => {
        e.preventDefault();
        if (!name.value.trim()) return toast('Type a name.');
        if (await act('player_add', { phone: phone.value, name: name.value })) renderPlayers();
      } }, field('Phone number', phone), field('Name on screen', name), h('button', { type: 'submit', class: 'primary' }, 'Add')),
      S.players.length ? h('table', { class: 'ptable' },
        h('thead', null, h('tr', null, ['Name', 'Phone ends in', 'On the line', 'Score', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', null, S.players.map((p) => h('tr', null,
          h('td', null, h('button', { type: 'button', class: 'link', onclick: async () => { await renamePlayer(p); renderPlayers(); } }, playerName(p))),
          h('td', null, p.last4 ? `••${p.last4}` : 'hidden'),
          h('td', null, p.online ? 'Yes' : 'Not yet'),
          h('td', null, p.score.toLocaleString('en-CA')),
          h('td', null, h('button', { type: 'button', class: 'danger small', onclick: async () => {
            if (confirm(`Remove ${playerName(p)}?`) && await act('player_remove', { id: p.id })) renderPlayers();
          } }, 'Remove'))))))
        : h('p', { class: 'muted' }, 'Nobody has called yet.')));
  }

  /* ----- settings ----- */
  async function openSettings() { await act('state'); renderSettings(); }
  function renderSettings() {
    if (!S) return;
    const g = S.game;
    const title = h('input', { type: 'text', maxlength: 80, value: g.title });
    const sub = h('input', { type: 'text', maxlength: 80, value: g.subtitle });
    const phone = h('input', { type: 'text', maxlength: 40, value: g.phone_display, placeholder: '514-555-0123' });
    const secs = h('input', { type: 'number', min: 10, max: 20, value: g.default_seconds });
    const bonus = h('input', { type: 'checkbox', checked: g.speed_bonus });
    const tw = h('input', { type: 'password', maxlength: 128, autocomplete: 'off', placeholder: 'Paste the Auth Token from the Twilio console' });
    const hook = `${FUNCTIONS_URL}/voice`;

    stage.replaceChildren(h('section', { class: 'screen admin narrow' },
      h('h1', null, 'Settings'),
      h('form', { class: 'card', onsubmit: async (e) => {
        e.preventDefault();
        if (await act('settings', {
          title: title.value.trim(), subtitle: sub.value.trim(), phone_display: phone.value.trim(),
          default_seconds: Math.min(20, Math.max(10, Math.round(Number(secs.value)) || 12)), speed_bonus: bonus.checked,
        })) toast('Saved.');
      } },
        h('h2', null, 'On the screen'),
        field('Title', title), field('Line under the title', sub),
        field('Phone number to show', phone, 'Exactly as you want the family to dial it.'),
        field('Seconds per question (10 to 20)', secs),
        h('label', { class: 'radio' }, bonus, 'Faster right answers earn more points (turn off to make it gentler)'),
        h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary' }, 'Save'))),
      demo ? h('div', { class: 'card' },
        h('h2', null, 'Phone line'),
        h('p', { class: 'muted' }, 'This is demo mode: the callers are pretend, and you can answer with keys 1–4 on this keyboard. Connect the real phone line by following the README.'))
      : h('form', { class: 'card', onsubmit: async (e) => {
        e.preventDefault();
        if (await act('twilio_token', { token: tw.value.trim() })) { toast('Phone line token saved.'); renderSettings(); }
      } },
        h('h2', null, 'Phone line (Twilio)'),
        h('p', { class: S.twilio_ready ? 'ok' : 'warn' }, S.twilio_ready ? '✓ Token saved. Calls are accepted.' : 'No token yet – every call is refused until you save it.'),
        field('In Twilio, set "A call comes in" (Webhook, HTTP POST) to', h('input', { type: 'text', readonly: true, value: hook, onfocus: (e) => e.target.select() })),
        field(S.twilio_ready ? 'Replace Auth Token' : 'Twilio Auth Token', tw, 'Stored on the server only. It is never shown again.'),
        h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary' }, 'Save token'))),
      h('div', { class: 'card' },
        h('h2', null, 'Start over'),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'ghost', onclick: async () => { if (confirm('Reset all scores and start from question 1?') && await act('reset', { players: false })) toast('Scores reset.'); } }, 'Reset scores'),
          h('button', { type: 'button', class: 'danger', onclick: async () => { if (confirm('Reset scores AND remove every player?') && await act('reset', { players: true })) toast('Everything reset.'); } }, 'Reset scores and remove players'),
          demo ? null : h('button', { type: 'button', class: 'ghost', onclick: async () => { await act('logout'); localStorage.removeItem(TOKEN_KEY); location.reload(); } }, 'Sign out')))));
  }

  /* ----- navigation, polling, boot ----- */
  function setView(v) {
    view = v; screenKey = ''; editing = null;
    renderBar();
    if (v === 'game') renderGame();
    else if (v === 'questions') openQuestions();
    else if (v === 'players') openPlayers();
    else openSettings();
  }

  async function poll() {
    clearTimeout(pollTimer);
    if (view === 'game' && !busy && !document.hidden) {
      try {
        const s = await api('state');
        S = s; offset = S.now - Date.now();
        $('#connBadge').hidden = true;
        renderGame();
      } catch (e) {
        if (e.status === 401 && !demo) return showAuth(true, 'Please sign in again.');
        $('#connBadge').hidden = false;
      }
    }
    pollTimer = setTimeout(poll, demo ? 250 : 700);
  }

  function start(isDemo) {
    demo = isDemo;
    api = isDemo ? makeDemo() : remote;
    bar.hidden = false;
    $('#demoBadge').hidden = !isDemo;
    view = 'game'; screenKey = '';
    poll();
  }

  function showAuth(claimed, note) {
    clearTimeout(pollTimer);
    bar.hidden = true;
    token = null; localStorage.removeItem(TOKEN_KEY);
    const code = h('input', { type: 'password', minlength: claimed ? 1 : 8, maxlength: 100, required: true, autocomplete: claimed ? 'current-password' : 'new-password' });
    const msg = h('p', { class: 'warn', role: 'alert' }, note || '');
    stage.replaceChildren(h('section', { class: 'screen auth-screen' },
      menorah(NIGHT, true),
      h('h1', { class: 'hero-title' }, 'Family Chanukah Game'),
      h('form', { class: 'card auth', onsubmit: async (e) => {
        e.preventDefault();
        try {
          const out = await remote(claimed ? 'login' : 'claim', { code: code.value });
          token = out.token; localStorage.setItem(TOKEN_KEY, token);
          if (!claimed) { // brand-new game: put the starter questions in so it is ready to play
            try { await remote('q_seed', { questions: starterQuestions() }); } catch (e) { /* can be loaded from the Questions tab */ }
          }
          start(false);
        } catch (err) {
          if (err.status === 409) return showAuth(true, 'A passcode already exists. Sign in with it.');
          msg.textContent = err.message;
        }
      } },
        h('h2', null, claimed ? 'Host sign-in' : 'Choose a host passcode'),
        claimed ? null : h('p', { class: 'muted' }, 'First time here. Pick a passcode of at least 8 characters; only the person running the game needs it.'),
        field('Passcode', code), msg,
        h('div', { class: 'row' },
          h('button', { type: 'submit', class: 'primary' }, claimed ? 'Sign in' : 'Save and continue'),
          h('button', { type: 'button', class: 'ghost', onclick: () => start(true) }, 'Try the demo instead')))));
    code.focus();
  }

  async function boot() {
    for (const t of bar.querySelectorAll('.tab')) t.addEventListener('click', () => setView(t.dataset.view));
    primaryBtn.addEventListener('click', primaryAction);
    $('#pauseBtn').addEventListener('click', togglePause);
    const soundBtn = $('#soundBtn');
    const paintSound = () => { soundBtn.textContent = sfx.on ? '🔊 Sound on' : '🔇 Sound off'; soundBtn.setAttribute('aria-pressed', String(sfx.on)); };
    soundBtn.addEventListener('click', () => { sfx.toggle(); paintSound(); });
    paintSound();
    document.addEventListener('pointerdown', sfx.unlock);
    document.addEventListener('keydown', sfx.unlock);
    document.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea, select') || view !== 'game' || !S || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ' && e.target.closest('button')) return; // the focused button handles its own Space
      if (e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); primaryAction(); }
      else if (e.key === 'p' || e.key === 'P') togglePause();
      else if (demo && /^[1-4]$/.test(e.key)) act('demo_answer', { digit: Number(e.key) });
    });
    requestAnimationFrame(frame);

    if (!FUNCTIONS_URL) return start(true);
    token = localStorage.getItem(TOKEN_KEY);
    try {
      const st = await remote('status');
      if (token) {
        try { await remote('state'); return start(false); } catch (e) { /* expired: fall through to sign-in */ }
      }
      showAuth(st.claimed);
    } catch (e) {
      showAuth(true, 'Cannot reach the game server. Check the internet connection.');
    }
  }

  boot();
})();
