# Prenotazione campi

Applicazione web per prenotare i campi di un circolo sportivo: tennis, padel, squash e calcio a 5.
Le prenotazioni stanno in un unico database, quindi tutti vedono lo stesso calendario.

## Chi può fare cosa

| Ruolo | Può |
|---|---|
| Gestore | Tutto, compresi orari, tariffe e accessi del personale |
| Segreteria | Prenotare, spostare, annullare, incassare, vedere il riepilogo, creare gli accessi dei giocatori |
| Giocatore | Vedere gli orari liberi, prenotare e disdire le proprie prenotazioni |

## Avvio in locale

Servono Node.js 22 e PostgreSQL 14 o successivo.

```sh
npm ci
createdb booking
DATABASE_URL=postgres://localhost/booking ADMIN_PASSWORD=una-password-lunga npm start
```

Poi apri http://localhost:3000 ed entra come `gestore`. Al primo accesso si sceglie una nuova password.
Le tabelle si creano e si aggiornano da sole all'avvio.

| Variabile | Significato |
|---|---|
| `DATABASE_URL` | Indirizzo del database (obbligatoria) |
| `ADMIN_LOGIN`, `ADMIN_PASSWORD` | Primo accesso, creato solo se non esiste nessun utente. Nome predefinito: `gestore` |
| `PORT` | Porta, predefinita 3000 |
| `NODE_ENV=production` | Da usare online, dietro un proxy HTTPS: attiva i cookie sicuri e legge l'indirizzo del visitatore da `X-Forwarded-For` |

Il repository non contiene password né dati del circolo: vanno solo nelle variabili dell'hosting e nel database.

## Versione di sviluppo su Render

`render.yaml` crea app e database nel piano gratuito, a Francoforte. Su Render: **New > Blueprint**, scegli questo repository
e il ramo `main`, poi scrivi `ADMIN_PASSWORD` (almeno 10 caratteri). Ogni modifica unita a `main` va online quando i test passano.

Limiti del piano gratuito: il database scade 30 giorni dopo la creazione e non ha copie di sicurezza; l'app si ferma
dopo 15 minuti senza visite e impiega circa un minuto a ripartire. Usarla solo con dati di prova.

## Test

I test svuotano il database indicato, che deve avere "test" nel nome.

```sh
TEST_DATABASE_URL=postgres://localhost/booking_test npm test
```

## Com'è fatto

- `public/rules.js`: campi, durate, prezzi e quote. Lo usano sia il server sia le pagine.
- `public/app.js`: le pagine di segreteria e giocatore.
- `src/api.js`: le operazioni, con i permessi di ogni ruolo.
- `src/db.js`: tabelle. Il vincolo `no_overlap` impedisce due prenotazioni sovrapposte anche se arrivano insieme.
- Ogni installazione serve un solo circolo.
