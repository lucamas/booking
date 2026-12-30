// Invio delle email con l'API di Brevo: Render gratuito non lascia uscire le connessioni SMTP.
/** Restituisce la funzione che spedisce { to, subject, text, html, from }, dove from è il nome di chi scrive, oppure null se l'invio non è configurato. */
export function mailer({ BREVO_API_KEY: key, MAIL_FROM: email, NODE_ENV }) {
  if (key && email) return async ({ to, subject, text, html, from }) => {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', signal: AbortSignal.timeout(10e3), headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: from, email }, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
    });
    if (!r.ok) throw new Error(`Brevo ${r.status}: ${(await r.text()).slice(0, 300)}`);
  };
  // In locale il messaggio si legge nel terminale.
  return NODE_ENV === 'production' ? null : async m => console.log(`Email a ${m.to}: ${m.subject}\n${m.text}`);
}

// Deve essere un indirizzo pubblico: l'immagine la scarica il programma di posta.
const LOGO = 'https://theclub.center/logo-email.png';
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const FONT = "font-family:Barlow,'Segoe UI',Helvetica,Arial,sans-serif";
// Le righe del campo dell'accesso: bianche al 38% sul nero.
const LINE = '#616161';
/** Un campo da tennis visto dall'alto, disegnato con le celle di una tabella. Il codice sta al centro, tra le righe di servizio. Anche su computer è largo come su un telefono, per restare in proporzione. */
function tennisCourt(code) {
  const L = `2px solid ${LINE}`, FLAT = 'padding:0;font-size:0;line-height:0', H = 53; // H = da una riga di singolo a metà campo
  const table = (rows, width = '100%', css = '') => `<table role="presentation" width="${width}" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;${css}">${rows}</table>`;
  const cell = (css, content = '&nbsp;', attrs = '') => `<td ${attrs} bgcolor="#000000" style="background:#000000;${css};${FLAT}">${content}</td>`;
  const lane = `<tr>${cell(`height:20px;border:${L}`, '&nbsp;', 'colspan="3" height="20"')}</tr>`;
  /** Il segno a metà della riga di fondo. */
  const mark = (align, top = '&nbsp;') => table(`<tr><td height="${H}" valign="top" style="height:${H}px;${FLAT}">${top}</td></tr><tr><td height="2" align="${align}" style="height:2px;${FLAT}"><div style="width:8px;height:2px;background:${LINE};${FLAT}"></div></td></tr><tr><td height="${H}" style="height:${H}px;${FLAT}">&nbsp;</td></tr>`);
  // Rete e riga centrale non si disegnano: taglierebbero il codice.
  const box = `<td width="60%" align="center" bgcolor="#000000" style="width:60%;padding:0;background:#000000;border-left:${L};border-right:${L};${FONT};font-size:38px;line-height:1;font-weight:700;letter-spacing:2px;text-indent:2px;color:#ffffff;white-space:nowrap">${code}</td>`;
  const ball = '<div style="width:12px;height:12px;margin:18px 0 0 40%;border-radius:6px;background:#e2ee4e;font-size:0;line-height:0"></div>';
  return table(`${lane}<tr>${cell(`width:20%;border-left:${L}`, mark('left'), 'width="20%"')}${box}${cell(`width:20%;border-right:${L}`, mark('right', ball), 'width="20%"')}</tr>${lane}`, '342', 'width:100%;max-width:342px;margin:0 auto');
}

/**
 * Email con il codice di conferma, a nome di TheClub: l'accesso è uno solo per tutti i circoli. In HTML e in solo testo. Colori e logo sono quelli dell'accesso.
 * L'unica immagine è il logo, in PNG perché molti programmi di posta non mostrano gli SVG: dove le immagini sono bloccate resta il nome scritto. Solo stili scritti nei tag.
 */
export function codeMail({ what = 'registrazione', name, code, minutes }) {
  const lost = what === 'password', why = lost ? 'per scegliere una nuova password' : 'per completare la registrazione';
  const not = lost ? 'Se non l’hai chiesto tu, ignora questo messaggio: la tua password resta quella di prima.' : 'Se non ti stai registrando, ignora questo messaggio.';
  return {
    subject: `${code} è il tuo codice per TheClub`,
    text: `Ciao ${name},\n\n${why}${lost ? '' : ' a TheClub'} scrivi questo codice nella pagina:\n\n${code}\n\nVale ${minutes} minuti. ${not}\n`,
    html: `<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Il tuo codice</title></head>
<body style="margin:0;padding:0;background:#f1f1f1">
<div style="display:none;max-height:0;overflow:hidden">Scrivilo nella pagina entro ${minutes} minuti.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f1f1"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:480px;background:#ffffff;border-radius:14px;overflow:hidden;${FONT};color:#151a24">
<tr><td bgcolor="#000000" style="background:#000000;padding:30px 28px 26px;font-size:32px;line-height:37px;font-weight:700;color:#ffffff"><img src="${LOGO}" width="180" height="37" alt="TheClub" style="display:block;border:0;${FONT};font-size:32px;line-height:37px;font-weight:700;color:#ffffff"></td></tr>
<tr><td style="padding:26px 28px 0;font-size:16px;line-height:1.5"><p style="margin:0 0 6px">Ciao ${esc(name)},</p><p style="margin:0 0 22px">${why} scrivi questo codice nella pagina.</p></td></tr>
<tr><td align="center" bgcolor="#000000" style="background:#000000;padding:24px 12px">${tennisCourt(code)}</td></tr>
<tr><td align="center" style="padding:22px 28px 28px;font-size:15px;line-height:1.5;color:#555d6b">Il codice vale <b style="color:#151a24">${minutes} minuti</b>. ${not}</td></tr>
</table></td></tr></table></body></html>`,
  };
}
