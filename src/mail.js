// Invio delle email con l'API di Brevo: Render gratuito non lascia uscire le connessioni SMTP.
/** Restituisce la funzione che spedisce { to, subject, text, from }, dove from è il nome di chi scrive, oppure null se l'invio non è configurato. */
export function mailer({ BREVO_API_KEY: key, MAIL_FROM: email, NODE_ENV }) {
  if (key && email) return async ({ to, subject, text, from }) => {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', signal: AbortSignal.timeout(10e3), headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: from, email }, to: [{ email: to }], subject, textContent: text }),
    });
    if (!r.ok) throw new Error(`Brevo ${r.status}: ${(await r.text()).slice(0, 300)}`);
  };
  // In locale il messaggio si legge nel terminale.
  return NODE_ENV === 'production' ? null : async m => console.log(`Email a ${m.to}: ${m.subject}\n${m.text}`);
}
