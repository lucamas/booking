import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { forget, get, onLost, post, restore, store } from './api';

const Ctx = createContext(null);
export const useData = () => useContext(Ctx);

/**
 * user = chi è entrato (null = nessuno, undefined = non si sa ancora); S = circolo, tariffe e prenotazioni come li manda /api/play.
 * club = ha già scelto il circolo: per ora ce n'è uno, e la volta dopo l'app si apre lì.
 */
export function DataProvider({ children }) {
  const [user, setUser] = useState(undefined), [S, setS] = useState(null), [club, setClub] = useState(false), [error, setError] = useState('');
  const v = useRef(''), who = useRef(0);

  const out = useCallback(() => { who.current++; v.current = ''; setS(null); setUser(null); }, []);
  const load = useCallback(async () => {
    const me = who.current;
    try {
      const d = await get('/api/play' + (v.current ? '?v=' + encodeURIComponent(v.current) : ''));
      if (me !== who.current) return; // nel frattempo è uscito
      if (!d.same) { v.current = d.v; setS(d); }
      setError('');
    } catch (e) { if (me === who.current) setError(e.message); throw e; }
  }, []);
  const start = useCallback(async () => {
    setError('');
    try {
      const { user: u } = await get('/api/me');
      if (!u) { await forget(); return out(); }
      setUser(u);
    } catch (e) { if (e.status === 403) { await forget(); out(); } else setError(e.message); }
  }, [out]);

  useEffect(() => {
    onLost(out);
    (async () => { setClub(!!await store.get('club').catch(() => null)); if (await restore()) await start(); else setUser(null); })();
  }, [out, start]);

  // Dati freschi quando si entra, quando si riapre l'app e ogni 30 secondi finché è aperta.
  const inside = !!user && !user.must_change;
  useEffect(() => {
    if (!inside) return;
    const go = () => { if (AppState.currentState !== 'background') load().catch(() => {}); };
    go();
    const timer = setInterval(go, 30000), sub = AppState.addEventListener('change', s => { if (s === 'active') go(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, [inside, load]);

  const value = useMemo(() => ({
    user, S, club, error, load, start,
    /** Accesso, registrazione o nuova password: ognuno, se riesce, fa entrare. */
    async enter(path, body) { const { user: u } = await post(path, body); who.current++; v.current = ''; setS(null); setUser(u); },
    async password(current, next) { await post('/api/password', { current, next }); setUser(u => ({ ...u, must_change: false })); },
    async logout() { try { await post('/api/logout'); } catch { /* senza rete si esce lo stesso da questo telefono */ } await forget(); await store.del('club').catch(() => {}); setClub(false); out(); },
    pickClub() { store.set('club', '1').catch(() => {}); setClub(true); },
    async book(q) { const { b } = await post('/api/play', { ...q, share: S.share }); setS(s => ({ ...s, b: [...s.b, b] })); load().catch(() => {}); return b; },
    async cancel(id) { try { await post(`/api/play/${id}/cancel`); } finally { await load().catch(() => {}); } },
    async saveMe(p) {
      await post('/api/play/me', p);
      setUser((await get('/api/me')).user); v.current = ''; await load().catch(() => {}); // nome e avviso nella conferma cambiano subito
    },
    async setLikes(sports) { const { likes } = await post('/api/play/sports', { sports }); setS(s => ({ ...s, likes })); },
  }), [user, S, club, error, load, start, out]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
