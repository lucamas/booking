# TheClub

Applicazione web per prenotare i campi di un circolo sportivo: tennis, padel, squash e calcio a 5.
Le prenotazioni stanno in un unico database, quindi tutti vedono lo stesso calendario.

## Chi può fare cosa

| Ruolo | Può |
|---|---|
| TheClub | Tutto ciò che può il gestore e, in più, decidere i campi del circolo e i loro sport. Per ora nessun accesso ha questo ruolo: arriverà con la pagina di TheClub |
| Gestore | Tutto il resto, compresi nomi e descrizioni dei campi, orari, tariffe, turni fissi, dati delle due aziende, maestri, tariffe delle lezioni, corsi, tipi di tessera, articoli in vendita, attività sociali, registratore telematico, sconto sulle ricariche, rettifiche del credito e accessi del personale |
| Segreteria | Prenotare, anche in modo continuativo, spostare, annullare, incassare, anche dal conto crediti, prenotare le lezioni con maestro e persone, vedere il riepilogo e il bilancio, tenere l'anagrafica delle persone e scegliere da lì chi prenota, vendere le tessere e gli articoli, prendere le iscrizioni alle attività sociali e ai corsi e incassarne le rate, ricaricare i conti crediti, creare gli accessi dei giocatori |
| Giocatore | Registrarsi da solo, vedere gli orari liberi, prenotare e disdire le proprie prenotazioni |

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
| `BREVO_API_KEY`, `MAIL_FROM` | Chiave API di [Brevo](https://www.brevo.com) e indirizzo del mittente, verificato su Brevo: servono per il codice inviato a chi si registra o ha dimenticato la password. Online, se mancano, i giocatori non possono registrarsi da soli; in locale il codice si legge nel terminale |
| `PORT` | Porta, predefinita 3000 |
| `NODE_ENV=production` | Da usare online, dietro un proxy HTTPS: attiva i cookie sicuri e legge l'indirizzo del visitatore da `X-Forwarded-For` |

Il repository non contiene password né dati del circolo: vanno solo nelle variabili dell'hosting e nel database.

## Versione di sviluppo, gratuita

L'app sta su Render e il database su Neon, entrambi a Francoforte.

1. Su Neon crea un progetto nella regione AWS Europe Central 1 (Frankfurt), PostgreSQL 16, e copia la stringa di connessione.
2. Su Render scegli **New > Blueprint**, questo repository e il ramo `main`. In `DATABASE_URL` incolla la stringa di Neon,
   in `ADMIN_PASSWORD` scrivi una password di almeno 10 caratteri.

Ogni modifica unita a `main` va online quando i test passano.

Limiti: l'app si ferma dopo 15 minuti senza visite e impiega circa un minuto a ripartire; il database ha 1 GB,
100 ore di calcolo al mese e si può riportare indietro solo di 6 ore. Usarla solo con dati di prova.

## Test

I test svuotano il database indicato, che deve avere "test" nel nome.

```sh
TEST_DATABASE_URL=postgres://localhost/booking_test npm test
```

## Com'è fatto

- `public/rules.js`: sport, durate, prezzi e quote. Lo usano sia il server sia le pagine.
- `public/app.js`: le pagine di segreteria e giocatore. Le funzioni sono le icone nella barra in alto (`FUNCS`): Calendario, Prenotazioni continuative (una finestra), Persone, Tessere, Attività sociali, Corsi, Proshop, Conto crediti, Scontrini (solo con il registratore attivo) e Configurazione. Le sezioni della configurazione, a gruppi, sono in `CONF`: il menu sta a sinistra della sezione, sul telefono si apre prima il menu e poi la sezione. Da Accessi la segreteria cambia anche la propria password; il giocatore, che non ha l'ingranaggio, la cambia dalla barra in alto.
- `public/accesso.html`, `.css` e `.js`: l'accesso, uguale per tutti i ruoli. Il server la mostra in `/` a chi non è entrato o deve ancora scegliere la password; agli altri, allo stesso indirizzo, dà l'app. Il vecchio indirizzo `/giocatori` porta lì. Contiene anche la registrazione dei giocatori (`register` in `api.js`): i dati obbligatori sono quelli di una tessera più l'email, che è il nome utente, e il codice fiscale è sempre quello calcolato. Ogni persona ha la sua email (`sameMail`): in Persone resta facoltativa, ma non può essere quella di un'altra scheda. L'email si conferma con un codice di 6 cifre (`sendCode`, tabella `email_codes`): vale 15 minuti e 5 tentativi, e finché non è giusto non si salva nulla dei dati. Il telefono deve essere un numero valido, italiano o estero con prefisso (`libphonenumber-js`), ma non si verifica di chi è. Con il codice giusto nasce l'accesso, con i dati solo in TheClub (`users.profile`): il circolo non vede né la persona né l'accesso, e chi non ha ancora prenotato può registrarsi di nuovo con la stessa email. Chi dimentica la password ne sceglie una nuova con un codice uguale (`forgot` e `recover`): vale per tutti i ruoli, se il nome utente è un'email; agli altri la dà il circolo da Accessi. Alla prima prenotazione, dopo l'avviso sulla condivisione dei dati, `joinClub` li passa alla scheda in Persone e svuota `profile`. Se nell'anagrafica c'è già una scheda con la stessa email, confermata con il codice, è la sua (`findCard`): si collega già alla registrazione, così trova tariffa e credito, e alla prima prenotazione i dati diversi diventano quelli dell'utente (`takeData`); tessere, credito e storico restano. Se invece il codice fiscale della scheda è un altro, se la scheda ha già un accesso, se l'email è su più schede, o se corrispondono solo il codice o nome e telefono, la prenotazione si ferma e l'accesso compare in segreteria (`asked`), che lo collega. Se il codice fiscale manca, come per quasi tutti i frequentatori, e il nome è diverso (`sameName`), si chiede all'utente "Sei tu?" (`ask`): con sì la scheda è la sua, con no ci pensa la segreteria. Dopo la registrazione si passa alla prenotazione in `app.js`. Uscendo, o a sessione scaduta, si torna all'accesso. Nello stesso browser si è collegati con un solo accesso alla volta.
- I campi stanno nella configurazione del circolo (`cfg.courts`, in ordine di calendario, con nome e sport). Li aggiunge, sposta e toglie solo chi gestisce TheClub (`users.super`, che per ora non ha nessuno e dalle pagine non si assegna). Un campo, o un suo sport, non si toglie finché ha prenotazioni da giocare (`freeCourt`); se è stato usato resta segnato come tolto (`off`), così le prenotazioni passate ne mostrano il nome, altrimenti sparisce.
- Nel calendario il nome di un campo mostra solo i campi di quello sport, la × nell'angolo li mostra di nuovo tutti. I campi tennis e calcio a 5 filtrano il calcio a 5.
- `public/cf.js`: calcolo e controllo del codice fiscale, omocodia compresa.
- `public/company.js`: caselle e controlli delle due aziende del circolo, quella fiscale (attività dei frequentatori) e quella non fiscale (attività dei soci). I dati e il logo, sempre PNG, stanno nella tabella `companies`; ogni incasso (`payments.company`) è di una delle due: la quota del campo ai soci se chi paga è socio il giorno della partita, altrimenti alla fiscale; le tessere sono sempre dei soci, gli articoli sempre della fiscale (`settle` in `api.js`). Le restituzioni escono dall'azienda che aveva incassato.
- `src/luoghi.json`: comuni, anche soppressi, e Stati esteri con il loro codice. Si aggiorna con `tools/luoghi.mjs`, di solito una volta l'anno.
  Dati da [python-codicefiscale](https://github.com/fabiocaccamo/python-codicefiscale), licenza MIT, copyright Fabio Caccamo.
- `src/api.js`: le operazioni, con i permessi di ogni ruolo.
- `src/mail.js`: invio delle email con l'API di Brevo, perché Render gratuito blocca le porte SMTP.
- `src/pdf.js`: base dei documenti in PDF, fatti con `pdfkit` e con i caratteri in `src/fonts`: intestazione con dati e logo dell'azienda dei soci.
- `src/member-form.js`: il modulo di tesseramento da firmare, dal messaggio dopo la vendita o dall'elenco Tessere. Riporta la scheda della persona com'è adesso (ciò che manca resta una riga da scrivere a penna) e la tessera venduta. I testi di ammissione e privacy sono lì, uguali per tutti.
- `src/receipt.js`: la ricevuta in PDF dell'iscrizione a un corso. Non si conserva: ogni volta riporta i pagamenti di quel momento, con i dati, il logo e il testo in fondo dell'azienda dei soci.
- `src/db.js`: tabelle. Il vincolo `no_overlap` impedisce due prenotazioni sovrapposte anche se arrivano insieme.
- La categoria di una persona non si scrive: è Socio chi ha una tessera (`memberships`) valida oggi, altrimenti Frequentatore.
- Vendendo una tessera a un Frequentatore si passa dalla sua scheda, da completare con ciò che serve al modulo (`missingData` in `rules.js`, email facoltativa); chi rinnova ci passa solo se manca qualcosa. Scheda (`details`) e tessera si salvano insieme.
- La tariffa segue chi prenota: socio se quel giorno ha una tessera valida, altrimenti esterno. Per i giocatori che prenotano da soli conta la persona collegata al loro accesso; senza collegamento sono esterni.
- Dal pulsante + a sinistra del nome si inserisce una persona con cognome, nome e telefono; il resto della scheda si completa in Persone.
- Le prenotazioni continuative (`planSeries` in `api.js`) sono normali, corsi o chiusure, su più campi e più giorni della settimana. `/api/series/check` dà l'elenco data per data, con il motivo di quelle non disponibili; `/api/series` lo ricalcola e prenota solo se è ancora quello visto (`sig`), altrimenti lo fa ricontrollare. Prezzo e tariffa sono quelli di una prenotazione singola; corsi e chiusure non hanno importo. Tutte hanno lo stesso `series`, con cui si annullano da una data in poi, su un campo o su tutti.
- Le lezioni (`type = 'lezione'`) hanno un maestro (`coaches`, collegato con `coach_id`) e da 1 a 4 posti per gli allievi, scelti dall'anagrafica anche dopo la prenotazione: un posto vuoto non costa nulla, ma la lezione non risulta pagata (`freeSeats`). Ognuna paga la tariffa della sua categoria in quel giorno per quel numero di persone (`cfg.les`, euro a persona per un'ora, in proporzione alla durata); con la tariffa a 0 non si prenota. In `pl[i]` stanno la categoria (`cat`) e l'importo (`c`), che resta se non cambiano sport, durata, numero di persone o categoria. Campo e luce sono compresi. Il nome della prenotazione è quello del primo allievo, o del maestro finché non ce ne sono (`lessonName`). Il vincolo `coach_busy` impedisce a un maestro due lezioni insieme; un maestro eliminato resta non attivo, con le sue lezioni. Le lezioni inserite prima delle tariffe non hanno persone: si segnano solo pagate (`isOldLesson`).
- I corsi (`courses`) sono riservati ai soci e li configura il gestore: disciplina, date, volte alla settimana tra cui scegliere (`freqs`) e ciò che si può comprare (`lengths`). `lengths[0]` è il corso intero, le altre sono i periodi in cui è diviso. Ognuna ha i prezzi in centesimi per frequenza (`pr`, 0 = non si può scegliere), i pagamenti ammessi per ogni frequenza (`pay`, in quante rate, 1 = unico) e le scadenze per ogni numero di rate (`due`, la prima rata è all'iscrizione). I controlli sono in `checkCourse`, usati sia dalla pagina sia dal server. Non sono ancora collegati ai corsi delle prenotazioni continuative.
- Un'iscrizione a un corso (`course_enrolments`) tiene periodo e frequenza del giorno in cui si fa, e le sue rate (`course_rates`) importi e scadenze: se poi il corso cambia, chi è iscritto resta com'era. Serve una tessera valida quel giorno. A corso iniziato (`courseRates`) le rate dei giorni già passati non si pagano, e di quella in corso si paga la parte dei giorni che restano fino alla scadenza della successiva, o alla fine, arrotondata all'euro per eccesso. Ogni rata si paga in denaro, sempre all'azienda dei soci e quindi senza scontrino, o con il conto crediti; quanto è pagato è la somma di `payments` e `credit_moves` con quel `rate_id`. Annullando l'iscrizione si sceglie se restituire tutto o nulla, e le rate non pagate non sono più dovute. Un corso che ha avuto iscrizioni non si elimina, si chiude.
- Il bilancio (`GET /api/balance`) somma gli incassi (`payments`) di un giorno per argomento (`INCOME` in `rules.js`) e per azienda, al netto delle restituzioni. `payments.art` è la parte di un incasso di prenotazione che riguarda gli articoli: si scrive al momento dell'incasso (`settle`), così i giorni passati non cambiano se poi la prenotazione viene modificata.
- La luce è compresa nel prezzo se la partita finisce dopo “Luci dalle”. Dalla finestra della prenotazione la segreteria può aggiungerla o toglierla: `light` è il suo importo dentro `price`, `light_set` la scelta fatta a mano, che resta anche spostando la prenotazione. La voce non si vede per gli sport con la luce a 0. Riguarda solo il costo, non comanda l'impianto.
- Gli articoli (`articles`, solo nome e prezzo) si vendono dal carrello accanto a ogni giocatore della prenotazione. Quelli venduti stanno nel suo posto (`pl[i].art`) con nome e prezzo di quel momento, si sommano alla sua quota del campo (`shares`) e si incassano insieme, ma sempre per l'azienda fiscale. Ciò che si paga copre prima la quota, poi gli articoli. Restano dovuti anche se la prenotazione viene annullata.
- Dal Proshop si vendono gli stessi articoli senza prenotazione (`sales`): si incassano subito, sempre all'azienda fiscale. Indicare chi compra è facoltativo. Una vendita registrata non si può annullare; quelle annullate quando era possibile restano segnate così (`st`).
- Le attività sociali (`activities`: tornei, gite...) hanno nome, date facoltative, costo e possono essere riservate ai soci. Un'iscrizione (`enrolments`) tiene il costo del giorno in cui si fa e si paga subito o dopo, in denaro o con il conto crediti; quanto è pagato è la somma dei suoi `payments` e del credito speso (`credit_moves`). Se il credito non basta, il resto rimane da pagare. Per un'attività riservata serve una tessera valida il giorno dell'iscrizione. L'incasso è dell'azienda dei soci se chi paga è socio quel giorno, altrimenti della fiscale, con lo scontrino. Annullando si restituisce tutto: il credito torna sul conto. Dopo l'ultimo giorno le iscrizioni si chiudono da sole; un'attività che ha avuto iscrizioni non si elimina, si chiude.
- Il conto crediti di una persona è la somma dei suoi movimenti (`credit_moves`). Le ricariche valgono quanto pagato (`paid`) più lo sconto (`bonus`), credito in regalo secondo la percentuale del gestore (`credit.pct`) e la categoria di quel giorno (`credit.who`: solo soci o tutti). Negli incassi conta solo quanto pagato, all'azienda dei soci se la persona è socia quel giorno, altrimenti a quella fiscale. Una ricarica registrata non si può annullare.
- Il gestore può aggiungere o togliere credito a mano da Configurazione, Conto crediti (`rettifica`, `POST /api/credits/adjust`): serve una descrizione (`note`) e il saldo non può andare sotto zero. È un'operazione di servizio: non passa da `payments`, quindi non conta nel riepilogo, nel bilancio e negli scontrini, e non entra nemmeno nel credito speso.
- Il credito si spende nelle prenotazioni, posto per posto dal conto di chi lo paga (`payer` in `rules.js`: un posto libero è di chi ha prenotato), e nel Proshop indicando chi compra. Se non basta si usa quello che c'è: nella prenotazione il resto rimane da pagare, nel Proshop si incassa subito. Il saldo non scende mai sotto zero, perché la persona resta bloccata durante il pagamento (`lockPurse`). In `pl[i]` la voce `cr` è la parte di `paid` pagata così. Se la quota si segna come non pagata, o va resa, il credito torna sul conto da cui era uscito (`storno`), prima dell'eventuale denaro. Non è un nuovo incasso: non passa da `payments` e nel riepilogo è una cifra a parte.
- Gli scontrini li emette il registratore telematico del circolo, un Epson FP-81II RT, solo per gli incassi dell'azienda fiscale. Li manda il browser della segreteria (`public/printer.js`), perché il server online non raggiunge la rete del circolo: la CSP di `/` autorizza solo l'indirizzo scritto in Configurazione. Con l'indirizzo in http serve un browser con il permesso di accesso alla rete locale (Chrome o Edge dalla versione 142); negli altri si usa https, dopo aver accettato il certificato del registratore. L'IVA dipende dal reparto (`cfg.doc.dep`), programmato nel registratore.
- Un documento è una riga di `receipts`; gli incassi che contiene lo indicano in `payments.receipt_id`. Da stampare sono quelli con `fisc` e senza documento: un totale negativo vuol dire che è stata restituita una quota già documentata, e lo scontrino va annullato. La forma di pagamento non si registra negli incassi, che sono generici: si sceglie prima di stampare (`receipts.card`), perché per legge lo scontrino deve riportare quella giusta. `payments.method` è di quando si sceglieva a ogni incasso e non si usa più. Prima dell'invio il documento si riserva (`stampa`, `annullo`); se l'esito è incerto resta così e lo chiarisce chi vede la carta, per non stamparlo due volte. Un annullo riguarda sempre lo scontrino intero: ciò che non è stato restituito si ristampa.
- I posti di una prenotazione non ancora assegnati hanno il nome vuoto e mostrano quello di chi ha prenotato.
- Il tennis ha tariffe separate per singolo (2 giocatori) e doppio (4); gli altri sport ne hanno una sola. Il formato si ricava dal numero di giocatori della prenotazione.
- Gli orari di apertura sono due: dal lunedì al venerdì (`open`, `close`) e sabato e domenica (`wopen`, `wclose`). Si leggono sempre con `hours(cfg, data)`. I festivi infrasettimanali seguono l'orario del loro giorno.
- La descrizione dei campi (`cfg.about`: superficie, coperto o scoperto) si scrive in Configurazione, Circolo e campi, e i giocatori la vedono quando scelgono il campo; ciò che manca non si mostra. Lì si segnano anche le luci: “comprese” il giocatore lo legge accanto alla tariffa, non nella descrizione, e conta nel prezzo: su quel campo la luce costa 0 (`lightCost`). Una prenotazione spostata su un campo con le luci diverse cambia solo quella parte del prezzo (`keepLight`). Dove le luci sono a parte, chi prenota legge accanto alla tariffa quanto aggiungono, e se la tariffa è quella serale (`playRate`).
- Accanto alle ore libere il giocatore vede le tariffe dello sport scelto, nella sua categoria (`vPrices`), e, se ha mai avuto movimenti, il saldo del conto crediti con i movimenti (`GET /api/play/credit`). Le descrizioni delle rettifiche restano al gestore.
- Dopo l'accesso il giocatore sceglie il circolo (`vClubs`), poi prenota; il nome del circolo nella barra in alto riporta all'elenco. Per ora l'elenco ha solo il circolo di questa installazione. Il riquadro mostra anche indirizzo e città (`cfg.addr`, `cfg.city`), che il gestore scrive in Configurazione, Circolo e campi. Chi ha credito nel conto di quel circolo ne vede lì il saldo. Lo sfondo è la foto che il gestore carica in Configurazione, Circolo e campi (`POST /api/photo`): la pagina la rimpicciolisce e la converte in JPEG, il file sta nella tabella `club_photo` e la sua versione in `cfg.photo`. Il circolo scelto è nell'indirizzo (`#prenota`), quindi valgono Ricarica e Indietro. Segreteria e gestore entrano direttamente nel loro circolo.
- Il giocatore ha un menu con il suo nome in alto: I miei dati, Cambia password, Esci. Dei suoi dati cambia solo telefono e indirizzo (`POST /api/play/me`), nella scheda in Persone; nome, nascita, codice fiscale ed email li vede ma li corregge la segreteria.
- I turni fissi (`cfg.slots`) sono regole per sport e giorni della settimana, che il gestore scrive in Configurazione. Valgono solo per i giocatori: una prenotazione che tocca un turno deve occuparlo per intero (`turnProblem` in `rules.js`), e all'inizio di un turno l'unica durata è la sua (`playerDurations`), anche se lo sport non si può allungare. Il controllo è in `POST /api/play`; `GET /api/play` dà le regole a chi mostra gli orari. Un turno fuori dall'orario di apertura di un giorno quel giorno non vale. Le prenotazioni della segreteria non passano da qui.
- Ogni installazione serve un solo circolo.
