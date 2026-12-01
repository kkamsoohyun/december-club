/* 다른 접속자와 위치 주고받기
   - Supabase 키가 있으면 Supabase Realtime(브로드캐스트 + 접속 상태)으로 모든 접속자와
   - 없으면 같은 브라우저의 다른 탭끼리만 (로컬에서 시험해 볼 때)
   위치는 저장하지 않고 흘려보내기만 함 */
import { SUPABASE } from './config.js';

const SB_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
export const myId = Math.random().toString(36).slice(2, 10);   // 이번 접속(탭) 하나를 가리키는 이름

/**
 * @param {{ no:number, onPos:(m:object)=>void, onThrow:(m:object)=>void, onLeave:(id:string)=>void, onJoin:()=>void, onCount?:(n:number)=>void, onSync?:(list:object[])=>void, onBall?:(m:object)=>void }} h
 * @returns {Promise<{ send:(msg:object)=>void, emit:(event:string, msg:object)=>void, track:(msg:object)=>void }>}
 *   위치 보내기 / 눈 던지기 같은 일 알리기 / 접속 상태에 마지막 자리 남기기(자리 비울 때)
 */
export async function connect({ no, onPos, onThrow, onLeave, onJoin, onCount = () => {}, onSync = () => {}, onBall = () => {} }) {
  const none = { send() {}, emit() {}, track() {} };
  if (SUPABASE.url && SUPABASE.anonKey) {
    try {
      const { createClient } = await import(SB_JS);
      const sb = createClient(SUPABASE.url, SUPABASE.anonKey, {
        auth: { persistSession: false },
        realtime: { params: { eventsPerSecond: 10 } },
      });
      const ch = sb.channel('december-village', {
        config: { broadcast: { self: false }, presence: { key: myId } },
      });
      let ready = false;
      let meta = { no };                                    // 접속 상태에 붙여 두는 내 정보 (자리 비울 때 마지막 자리 포함)
      ch.on('broadcast', { event: 'pos' }, ({ payload }) => payload && payload.id !== myId && onPos(payload));
      ch.on('broadcast', { event: 'throw' }, ({ payload }) => payload && payload.id !== myId && onThrow(payload));
      ch.on('broadcast', { event: 'ball' }, ({ payload }) => payload && payload.id !== myId && onBall(payload));
      ch.on('broadcast', { event: 'bye' }, ({ payload }) => payload && onLeave(payload.id));
      ch.on('presence', { event: 'leave' }, ({ key }) => onLeave(key));
      ch.on('presence', { event: 'join' }, ({ key }) => { if (key !== myId) onJoin(); });
      // 지금 접속해 있는 사람 수 (탭 하나 = 한 명, 나 포함)
      // 접속 상태 목록: 위치를 못 보내는 사람(자리 비움)도 남긴 자리로 보여 주려고 같이 넘김
      ch.on('presence', { event: 'sync' }, () => {
        const st = ch.presenceState();
        onCount(Math.max(1, Object.keys(st).length));
        onSync(Object.entries(st).filter(([k]) => k !== myId).map(([k, metas]) => ({ ...metas[metas.length - 1], id: k })));
      });
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') { ready = true; ch.track(meta); onJoin(); }
        else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') ready = false;
      });
      addEventListener('pagehide', () => { ch.send({ type: 'broadcast', event: 'bye', payload: { id: myId } }); });
      return {
        send: (msg) => { if (ready) ch.send({ type: 'broadcast', event: 'pos', payload: msg }); },
        emit: (event, msg) => { if (ready) ch.send({ type: 'broadcast', event, payload: msg }); },
        track: (msg) => { meta = { ...msg, no }; delete meta.id; if (ready) ch.track(meta); },
      };
    } catch (e) {
      console.warn('실시간 연결 실패 — 혼자 걷기로 계속', e);
      return none;
    }
  }

  // 로컬 시험용: 같은 브라우저 탭끼리
  if (!('BroadcastChannel' in window)) return none;
  const bc = new BroadcastChannel('december-village');
  const seen = new Map();                                   // 다른 탭 → 마지막 소식 시각
  const count = () => onCount(1 + seen.size);
  setInterval(() => {
    const now = Date.now();
    for (const [id, at] of seen) if (now - at > 60000) { seen.delete(id); onLeave(id); }   // 1분 넘게 조용하면 나간 걸로
    count();
  }, 3000);
  bc.onmessage = ({ data }) => {
    if (!data || data.id === myId) return;
    if (data.type === 'bye') { seen.delete(data.id); count(); onLeave(data.id); return; }
    const isNew = !seen.has(data.id);
    seen.set(data.id, Date.now());
    if (isNew) count();
    if (data.type === 'hello') onJoin();
    else if (data.type === 'throw') onThrow(data);
    else if (data.type === 'ball') onBall(data);
    else onPos(data);
  };
  addEventListener('pagehide', () => bc.postMessage({ type: 'bye', id: myId }));
  bc.postMessage({ type: 'hello', id: myId });
  count();
  return {
    send: (msg) => bc.postMessage(msg),
    emit: (event, msg) => bc.postMessage({ ...msg, type: event }),
    track: (msg) => bc.postMessage(msg),
  };
}
