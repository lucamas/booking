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

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const FONT = "font-family:Barlow,'Segoe UI',Helvetica,Arial,sans-serif";
/** Un campo da tennis visto dall'alto, disegnato con le celle di una tabella. Il codice sta nei riquadri di servizio, tre cifre per parte della rete. */
function tennisCourt(code) {
  const L = '2px solid #ffffff', FLAT = 'padding:0;font-size:0;line-height:0', H = 53; // H = da una riga di singolo a metà campo
  const table = (rows, css = '') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;${css}">${rows}</table>`;
  const blue = (css, content = '&nbsp;', attrs = '') => `<td ${attrs} bgcolor="#174a9c" style="background:#174a9c;${css};${FLAT}">${content}</td>`;
  const net = `<td width="4" bgcolor="#151a24" style="width:4px;background:#151a24;${FLAT}">&nbsp;</td>`;
  const out = `<tr><td colspan="2" height="12" style="height:12px;${FLAT}">&nbsp;</td>${net}<td colspan="2" style="${FLAT}">&nbsp;</td></tr>`;
  const lane = `<tr>${blue(`height:20px;border:${L};border-right:0`, '&nbsp;', 'colspan="2" height="20"')}${net}${blue(`border:${L};border-left:0`, '&nbsp;', 'colspan="2"')}</tr>`;
  /** Il segno a metà della riga di fondo. */
  const mark = (align, top = '&nbsp;') => table(`<tr><td height="${H}" valign="top" style="height:${H}px;${FLAT}">${top}</td></tr><tr><td height="2" align="${align}" style="height:2px;${FLAT}"><div style="width:8px;height:2px;background:#ffffff;${FLAT}"></div></td></tr><tr><td height="${H}" style="height:${H}px;${FLAT}">&nbsp;</td></tr>`);
  // Dietro le cifre la riga centrale non si disegna: sembrerebbe un trattino.
  const box = (digits, edge) => `<td width="30%" align="center" bgcolor="#174a9c" style="width:30%;padding:0;background:#174a9c;border-${edge}:${L};${FONT};font-size:33px;line-height:1;font-weight:700;color:#ffffff;white-space:nowrap">${digits}</td>`;
  const ball = '<div style="width:12px;height:12px;margin:18px 0 0 40%;border-radius:6px;background:#e2ee4e;font-size:0;line-height:0"></div>';
  return table(`${out}${lane}<tr>${blue(`width:20%;border-left:${L}`, mark('left'), 'width="20%"')}${box(code.slice(0, 3), 'left')}${net}${box(code.slice(3), 'right')}${blue(`width:20%;border-right:${L}`, mark('right', ball), 'width="20%"')}</tr>${lane}${out}`, 'table-layout:fixed');
}

/**
 * Email con il codice di conferma, in HTML e in solo testo. Niente immagini, che molti programmi di posta
 * non mostrano, e solo stili scritti nei tag.
 */
export function codeMail({ club, name, code, minutes }) {
  return {
    subject: `${code} è il tuo codice per ${club}`,
    text: `Ciao ${name},\n\nper completare la registrazione a ${club} scrivi questo codice nella pagina:\n\n${code}\n\nVale ${minutes} minuti. Se non ti stai registrando, ignora questo messaggio.\n`,
    html: `<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Il tuo codice</title></head>
<body style="margin:0;padding:0;background:#e8edf5">
<div style="display:none;max-height:0;overflow:hidden">Scrivilo nella pagina di registrazione entro ${minutes} minuti.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#e8edf5"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background:#ffffff;border-radius:14px;overflow:hidden;${FONT};color:#151a24">
<tr><td style="padding:30px 28px 0;font-size:16px;line-height:1.5"><p style="margin:0 0 18px;font-size:26px;line-height:1.15;font-weight:700;color:#174a9c">${esc(club)}</p>
<p style="margin:0 0 6px">Ciao ${esc(name)},</p><p style="margin:0 0 22px">per completare la registrazione scrivi questo codice nella pagina.</p></td></tr>
<tr><td bgcolor="#2b7539" style="background:#2b7539;padding:4px 12px">${tennisCourt(code)}</td></tr>
<tr><td align="center" style="padding:22px 28px 28px;font-size:15px;line-height:1.5;color:#555d6b">Il codice vale <b style="color:#151a24">${minutes} minuti</b>. Se non ti stai registrando, ignora questo messaggio.</td></tr>
</table></td></tr></table></body></html>`,
  };
}
