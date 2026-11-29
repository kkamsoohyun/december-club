/* 음악 우체통: 연말에 함께 듣고 싶은 노래를 서로 추천하는 LP 자켓
   - 우체통을 누르면 열림. 왼쪽 자켓에 사람들이 신청한 노래 목록과 신청 칸
   - 노래를 누르면 자켓 뒤의 LP 판이 옆으로 빠져나와 돌면서 그 노래(30초 미리듣기)를 틀어 줌
     미리듣기는 iTunes 검색(키 필요 없음)으로 찾고, 전곡은 유튜브 검색 링크로
   - 내가 넣은 노래만 뺄 수 있음 */

import * as club from './club.js';
import { t } from './i18n.js';

const form = document.querySelector('.songs');
const lp = form.querySelector('.lp');
const list = form.querySelector('.songs__list');
const count = form.querySelector('.songs__count');
const err = form.querySelector('.songs__err');
const go = form.querySelector('.songs__go');
const record = form.querySelector('.lp__record');
const art = form.querySelector('.lp__art');
const labelText = form.querySelector('.lp__labelText');
const now = form.querySelector('.lp__now');
const nowText = form.querySelector('.lp__nowText');
const full = form.querySelector('.lp__full');
const fields = { title: form.elements.title, artist: form.elements.artist, note: form.elements.note };

let songs = [];
let state = 'idle';           // loading | ready | error
let onClose = null;
let loadSeq = 0;              // 늦게 도착한 옛 목록이 새 목록을 덮지 않도록

export const isOpen = () => !form.hidden;

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const youtube = (s) => `https://www.youtube.com/results?search_query=${encodeURIComponent(`${s.title} ${s.artist || ''}`.trim())}`;

/* ───────── 플레이어 ───────── */
const audio = new Audio();
audio.preload = 'none';
const previews = new Map();   // 노래 id → { url, art } | null
let current = null;           // 지금 판에 올린 노래
let playSeq = 0;
let phase = 'idle';           // idle | finding | playing | paused | none | blocked

// 아주 짧은 무음 — 누른 순간에 재생을 '허락'받아 두면, 검색이 끝난 뒤에도 사파리에서 소리가 남
const SILENT = (() => {
  const n = 800, b = new Uint8Array(44 + n);
  const w = (o, s) => [...s].forEach((c, i) => { b[o + i] = c.charCodeAt(0); });
  const v = new DataView(b.buffer);
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
  b.fill(128, 44);
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...b))}`;
})();

async function findPreview(song) {
  if (previews.has(song.id)) return previews.get(song.id);
  const term = `${song.title} ${song.artist || ''}`.trim();
  const q = new URLSearchParams({ term, media: 'music', entity: 'song', limit: '8', country: 'US' });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  let found = null;
  try {
    const res = await fetch(`https://itunes.apple.com/search?${q}`, { signal: ctrl.signal });
    const { results = [] } = await res.json();
    const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
    const want = norm(song.artist);
    const ok = results.filter((r) => r.previewUrl);
    const best = (want && ok.find((r) => norm(r.artistName).includes(want) || want.includes(norm(r.artistName)))) || ok[0];
    if (best) found = { url: best.previewUrl, art: (best.artworkUrl100 || '').replace('100x100bb', '600x600bb') };
  } catch { /* 검색 실패 → 미리듣기 없음 */ }
  clearTimeout(timer);
  if (found || !ctrl.signal.aborted) previews.set(song.id, found);
  return found;
}

function paint() {
  const s = current;
  lp.classList.toggle('is-out', !!s);
  lp.classList.toggle('is-playing', phase === 'playing');
  window.Sound?.music?.duck?.(phase === 'playing');
  labelText.textContent = s ? s.title : 'December Club';
  now.hidden = !s;
  if (s) {
    const vars = { title: esc(s.title), artist: s.artist ? ` — ${esc(s.artist)}` : '' };
    const key = { finding: 'songs.finding', playing: 'songs.playing', paused: 'songs.paused', none: 'songs.noPreview', blocked: 'songs.blocked' }[phase];
    nowText.innerHTML = key ? t(key, vars) : '';
    full.href = youtube(s);
    full.textContent = t('songs.full');
  }
  for (const li of list.children) {
    const on = !!s && li.dataset.id === String(s.id);
    li.classList.toggle('is-current', on);
    const icon = li.querySelector('.song__icon');
    if (icon) icon.textContent = on && phase === 'playing' ? '❚❚' : '▶';
  }
}

async function play(song) {
  // 같은 노래를 다시 누르면 멈춤 / 이어 듣기
  if (current?.id === song.id && phase === 'playing') { audio.pause(); phase = 'paused'; paint(); return; }
  if (current?.id === song.id && (phase === 'paused' || phase === 'blocked') && previews.get(song.id)) {
    phase = 'playing'; paint();
    audio.play().catch(() => { phase = 'blocked'; paint(); });
    return;
  }
  const my = ++playSeq;
  current = song;
  phase = 'finding';
  art.classList.remove('is-on');
  audio.pause();
  audio.src = SILENT;                                       // 누른 순간에 재생 허락 받아 두기
  audio.play().catch(() => {});
  paint();
  const found = await findPreview(song);
  if (my !== playSeq || !isOpen()) return;
  if (!found) { audio.pause(); phase = 'none'; paint(); return; }
  if (found.art) { art.src = found.art; art.onload = () => { if (current?.id === song.id) art.classList.add('is-on'); }; }
  audio.src = found.url;
  phase = 'playing';
  paint();
  try { await audio.play(); } catch { if (my === playSeq) { phase = 'blocked'; paint(); } }
}

function stop() {
  playSeq++;
  audio.pause();
  audio.removeAttribute('src');
  current = null;
  phase = 'idle';
  art.classList.remove('is-on');
  paint();
}

audio.addEventListener('ended', () => { if (phase === 'playing') { phase = 'paused'; audio.currentTime = 0; paint(); } });
record.addEventListener('click', () => {
  if (current) play(current);
  else if (songs[0]) play(songs[0]);
});

/* ───────── 창 뒤로 내리는 눈 (열려 있는 동안만) ───────── */
const snow = (() => {
  const cv = form.querySelector('.songs__snow');
  const g = cv.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let flakes = [], raf = 0, last = 0, w = 0, h = 0, dpr = 1;
  const make = (anyY) => {
    const z = Math.random();                                  // 0 = 멀리(작고 느림) … 1 = 가까이
    return {
      x: Math.random() * w, y: anyY ? Math.random() * h : -10,
      r: 0.8 + z * 2.6, vy: 18 + z * 46, sway: 10 + z * 22,
      ph: Math.random() * Math.PI * 2, sp: 0.4 + Math.random() * 0.8, a: 0.35 + z * 0.55,
    };
  };
  const resize = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    w = cv.clientWidth; h = cv.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const n = Math.round(Math.min(220, (w * h) / 6500) * (calm ? 0.4 : 1));
    flakes = Array.from({ length: n }, () => make(true));
  };
  const frame = (ts) => {
    const dt = Math.min(0.05, (ts - (last || ts)) / 1000);
    last = ts;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    for (const f of flakes) {
      f.y += f.vy * dt * (calm ? 0.3 : 1);
      f.ph += f.sp * dt;
      if (f.y > h + 10) Object.assign(f, make(false));
      const x = f.x + Math.sin(f.ph) * f.sway;
      g.globalAlpha = f.a;
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(x, f.y, f.r, 0, Math.PI * 2); g.fill();
    }
    raf = requestAnimationFrame(frame);
  };
  return {
    start() { if (raf) return; resize(); last = 0; raf = requestAnimationFrame(frame); addEventListener('resize', resize); },
    stop() { cancelAnimationFrame(raf); raf = 0; removeEventListener('resize', resize); g.clearRect(0, 0, cv.width, cv.height); },
  };
})();

/* ───────── 목록 ───────── */
const msg = (key) => el('li', 'is-msg', t(key));

function render() {
  list.replaceChildren();
  count.textContent = state === 'ready' && songs.length ? t('songs.hint', { n: songs.length }) : '';
  if (state === 'loading') list.append(msg('songs.loading'));
  else if (state === 'error') list.append(msg('songs.err'));
  else if (!songs.length) list.append(msg('songs.empty'));
  else songs.forEach((s, i) => {
    const li = el('li');
    li.dataset.id = String(s.id);
    const btn = el('button', 'song__play');
    btn.type = 'button';
    const body = el('span', 'song__body');
    const title = el('span', 'song__title', s.title);
    if (s.artist) title.append(el('span', 'song__artist', ` · ${s.artist}`));
    body.append(title);
    if (s.note) body.append(el('span', 'song__note', s.note));
    body.append(el('span', 'song__from', t('songs.from', { name: club.memberName(s.member) })));
    btn.append(el('span', 'song__no', String(i + 1).padStart(2, '0')), body, el('span', 'song__icon', '▶'));
    btn.addEventListener('click', () => play(s));
    li.append(btn);
    if (club.isMySong(s)) {
      const rm = el('button', 'song__remove', t('songs.remove'));
      rm.type = 'button';
      rm.addEventListener('click', () => remove(s, rm));
      li.append(rm);
    }
    list.append(li);
  });
  paint();
}

async function load(quiet = false) {
  const seq = ++loadSeq;
  if (!quiet) { state = 'loading'; render(); }
  try {
    await club.refreshNames?.();
    const fresh = await club.fetchSongs();
    if (seq !== loadSeq) return;
    songs = fresh;
    state = 'ready';
  } catch { if (seq !== loadSeq) return; if (!quiet) state = 'error'; }
  if (isOpen()) render();
}

async function remove(song, btn) {
  btn.disabled = true;
  try {
    await club.removeSong(song);
    if (current?.id === song.id) stop();
    songs = songs.filter((s) => s.id !== song.id);
    render();
  } catch { btn.disabled = false; }
}

/** 열기 (닫히면 done 호출) */
export function open(done) {
  if (isOpen()) return;
  onClose = done;
  err.textContent = club.isOnline() ? '' : t('songs.solo');
  for (const f of Object.values(fields)) f.value = '';
  go.disabled = false;
  form.hidden = false;
  snow.start();
  load();
  window.Sound?.swish?.(0.4);
}
export function close() {
  if (!isOpen()) return;
  stop();
  snow.stop();
  form.hidden = true;
  onClose?.();
  onClose = null;
}

// 입력 중에는 캐릭터가 걷지 않도록 키를 여기서 멈춤
for (const ev of ['keydown', 'keyup']) form.addEventListener(ev, (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
form.addEventListener('pointerdown', (e) => { if (e.target === form) close(); });
form.querySelector('.songs__x').addEventListener('click', close);
document.addEventListener('lang:change', () => { if (isOpen()) render(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && phase === 'playing') { audio.pause(); phase = 'paused'; paint(); } });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = fields.title.value.trim();
  if (!title) { err.textContent = t('songs.needTitle'); fields.title.focus(); return; }
  go.disabled = true;
  err.textContent = '';
  try {
    const song = await club.addSong({ title, artist: fields.artist.value, note: fields.note.value });
    loadSeq++;                                         // 불러오던 목록은 버리고
    songs = [song, ...songs.filter((s) => s.id !== song.id)];
    state = 'ready';
    for (const f of Object.values(fields)) f.value = '';
    render();
    list.scrollTop = 0;
    window.Sound?.swish?.(0.5);
    load(true);                                        // 그 사이 다른 멤버가 넣은 곡까지 다시 받아 옴
  } catch (ex) {
    err.textContent = t(/too many/.test(ex.message) ? 'songs.tooMany' : 'songs.fail');
  }
  go.disabled = false;
});
