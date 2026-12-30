import { useState } from 'react';
import { post } from './api';
import { Field, LinkText } from './ui';

export const CodeField = p => <Field label="Codice di 6 cifre" keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={12} {...p} />;

/** Invio di un modulo con un codice via email: run mostra attesa ed errore; again manda un altro codice. */
export function useSend() {
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [info, setInfo] = useState('');
  const run = async fn => { setBusy(true); setErr(''); setInfo(''); try { await fn(); } catch (e) { setErr(e.message); } setBusy(false); };
  const again = (path, body) => run(async () => { await post(path, body); setInfo('Codice inviato: vale solo l’ultimo.'); });
  return { busy, err, info, run, again, clear: () => { setErr(''); setInfo(''); } };
}
export const Again = ({ busy, onPress }) => <LinkText onPress={() => { if (!busy) onPress(); }}>Invia un altro codice</LinkText>;
/** Le stesse regole del server, dette prima di inviare. */
export const need = (code, password) => {
  if (code !== null && !/^(\s*\d){6}\s*$/.test(code)) throw new Error('Scrivi il codice di 6 cifre arrivato per email.');
  if (password !== null && password.length < 10) throw new Error('La password deve avere almeno 10 caratteri.');
};
export const isMail = s => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
