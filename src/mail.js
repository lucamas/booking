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
/**
 * Email con il codice di conferma, in HTML e in solo testo. Il codice sta su un campo disegnato con i bordi delle celle:
 * niente immagini, che molti programmi di posta non mostrano, e solo stili scritti nei tag.
 */
export function codeMail({ club, name, code, minutes }) {
  const side = edge => `<td width="26" style="width:26px;border-${edge}:2px solid #7f9dcb;font-size:0">&nbsp;</td>`;
  const row = (h, cell) => `<tr>${side('right')}<td height="${h}" align="center" style="height:${h}px;${cell}</td>${side('left')}</tr>`;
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
<tr><td bgcolor="#174a9c" style="background:#174a9c;padding:16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:2px solid #7f9dcb;border-collapse:separate">
${row(26, `border-bottom:2px solid #7f9dcb;font-size:0">&nbsp;`)}
${row(92, `${FONT};font-size:42px;line-height:1;font-weight:700;letter-spacing:7px;padding-left:7px;color:#ffffff;white-space:nowrap">${code}`)}
${row(26, `border-top:2px solid #7f9dcb;font-size:0">&nbsp;`)}
</table></td></tr>
<tr><td height="5" bgcolor="#e2ee4e" style="height:5px;background:#e2ee4e;font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="padding:22px 28px 28px;font-size:15px;line-height:1.5;color:#555d6b">Il codice vale <b style="color:#151a24">${minutes} minuti</b>. Se non ti stai registrando, ignora questo messaggio.</td></tr>
</table></td></tr></table></body></html>`,
  };
}
