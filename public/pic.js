import { SPORTS } from './rules.js';
// Disegno di un campo visto dall’alto, per ognuno dei suoi sport.
export function pic(sp){
 const col={tennis:'#b4462a',padel:'#1f62c4',calcio:'#2b7539',squash:'#7a3b69'}, multi=sp.length>1;
 const T='<path d="M12 8H48V92H12ZM17 8V92M43 8V92M17 30H43M17 70H43M30 30V70M8 50H52"/>';
 const C='<path d="M5 5H55V95H5ZM5 50H55M18 5A12 13 0 0 0 42 5M18 95A12 13 0 0 1 42 95"/><circle cx="30" cy="50" r="10"/>';
 const g={tennis:T,padel:'<path d="M8 6H52V94H8ZM8 24H52M8 76H52M30 24V76"/><path d="M4 50H56" stroke-width="2.6"/>',calcio:C,squash:'<path d="M8 6H52V94H8ZM8 54H52M30 54V94M8 54H20V67H8M52 54H40V67H52"/><path d="M8 6H52" stroke-width="4"/>'};
 return `<svg viewBox="0 0 60 100" aria-hidden="true"><rect width="60" height="100" rx="3" fill="${col[sp.at(-1)]}"/><g fill="none" stroke="#fff" stroke-width="1.6">${multi?`<g opacity=".95">${g[sp.at(-1)]}</g><g stroke="#e2ee4e">${g[sp[0]]}</g>`:g[sp[0]]}</g>${multi?'':'<rect x=".6" y=".6" width="58.8" height="98.8" rx="2.6" fill="none" stroke="#fff" stroke-opacity=".45"/>'}</svg>`}
/** Caselle per scegliere gli sport che interessano a un giocatore, nella registrazione e nei suoi dati. */
export const picks = (likes = []) => `<div class="picks">${Object.entries(SPORTS).map(([k, s]) => `<label style="--c:var(--${k})"><input type="checkbox" id="like-${k}" value="${k}"${likes.includes(k) ? ' checked' : ''}>${s.n}</label>`).join('')}</div>`;
/** Gli sport segnati in quelle caselle. */
export const picked = el => [...el.querySelectorAll('.picks input:checked')].map(i => i.value);
