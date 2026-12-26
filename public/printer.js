// Dialogo con il registratore telematico Epson (FP-81II RT) secondo la guida "ePOS Fiscal Print Solution":
// un documento XML per richiesta, inviato dal browser a fpmate.cgi nella rete del circolo. Importi in centesimi.
import { printerUrl } from './rules.js';

const attr = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const tag = (name, o) => `<${name} operator="1"${Object.entries(o).map(([k, v]) => ` ${k}="${attr(v)}"`).join('')} />`;
const money = c => (c / 100).toFixed(2);
/** Una riga dello scontrino ha al massimo 38 caratteri. */
const line = s => String(s).replace(/[^\p{L}\p{N}\p{P}\p{Zs}+=]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 38);

export function saleXml(r) {
  const pay = (n, description, paymentType, index) => n ? tag('printRecTotal', { description, payment: money(n), paymentType, index, justification: 1 }) : '';
  return `<printerFiscalReceipt>${tag('beginFiscalReceipt', {})}${r.lines.map(l => tag('printRecItem', { description: line(l.t), quantity: l.q, unitPrice: money(l.c), department: l.rep, justification: 1 })).join('')}${
    pay(r.total - r.card, 'Contanti', 0, 0)}${pay(r.card, 'Carta', 2, 1)}${tag('endFiscalReceipt', {})}</printerFiscalReceipt>`;
}
/** Documento di annullo: chiusura, progressivo, giorno (ggmmaaaa) e matricola di quello da annullare. */
export function voidXml(r) {
  const four = n => String(n).padStart(4, '0');
  return `<printerFiscalReceipt>${tag('printRecMessage', { messageType: 4, message: `VOID ${four(r.z)} ${four(r.n)} ${r.date.split('-').reverse().join('')} ${r.serial}` })}</printerFiscalReceipt>`;
}
const STATUS = `<printerCommand>${tag('queryPrinterStatus', { statusType: 0 })}</printerCommand>`;

/** Risposta: ok, codice dell'errore e, dopo uno scontrino, il suo numero. null se non è una risposta del registratore. */
export function parse(xml) {
  const head = /<response\b([^>]*)>/.exec(xml)?.[1];
  if (!head) return null;
  const at = k => new RegExp(`\\b${k}="([^"]*)"`).exec(head)?.[1] ?? '', el = k => new RegExp(`<${k}>\\s*([^<]*?)\\s*</${k}>`).exec(xml)?.[1] ?? '';
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(el('fiscalReceiptDate'));
  return { ok: at('success') === 'true', code: at('code'), z: +el('zRepNumber') || 0, n: +el('fiscalReceiptNumber') || 0, date: d ? `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : '' };
}
async function send(cfg, body, wait) {
  const r = await fetch(`${printerUrl(cfg)}/cgi-bin/fpmate.cgi?devid=local_printer&timeout=${wait}`, {
    method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8' }, signal: AbortSignal.timeout(wait + 5000), credentials: 'omit',
    body: `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${body}</s:Body></s:Envelope>`,
  });
  return parse(await r.text());
}
/** Il registratore risponde? Si chiede prima di ogni documento: se è spento non parte nulla e non resta nulla in sospeso. */
export async function check(cfg) {
  const r = await send(cfg, STATUS, 5000).catch(() => null);
  if (!r) throw new Error('Il registratore non risponde. Controlla che sia acceso, che questo dispositivo sia nella rete del circolo e che il browser abbia il permesso di accedere alla rete locale.');
  if (!r.ok) throw new Error(`Il registratore segnala un problema${r.code ? `: ${r.code}` : ''}. Controlla carta e coperchio.`);
}
/** Manda un documento. Restituisce la risposta, oppure null se non si sa se è uscito: in quel caso decide chi guarda la carta. */
export async function print(cfg, xml) {
  const r = await send(cfg, xml, 15000).catch(() => null);
  return r && !r.ok && /TIMEOUT/i.test(r.code) ? null : r;
}
