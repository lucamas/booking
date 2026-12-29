import pg from 'pg';
import { defaultConfig, today } from '../public/rules.js';
import * as CF from '../public/cf.js';

pg.types.setTypeParser(1082, v => v); // le date restano "AAAA-MM-GG"
pg.types.setTypeParser(20, Number); // bigint: gli importi in centesimi stanno comodamente in un numero

// Ogni voce si applica una volta sola, in ordine. Non modificare quelle già pubblicate: aggiungerne di nuove.
const MIGRATIONS = [`
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE users (
  id serial PRIMARY KEY,
  login text NOT NULL UNIQUE,
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  role text NOT NULL CHECK (role IN ('gestore','segreteria','giocatore')),
  cat text NOT NULL DEFAULT 'socio' CHECK (cat IN ('socio','esterno')),
  pass text NOT NULL,
  must_change boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE config (id int PRIMARY KEY CHECK (id = 1), data jsonb NOT NULL);
CREATE TABLE bookings (
  id serial PRIMARY KEY,
  court text NOT NULL,
  sport text NOT NULL,
  date date NOT NULL,
  start_min int NOT NULL CHECK (start_min >= 0 AND start_min % 30 = 0),
  dur int NOT NULL CHECK (dur >= 30 AND dur % 30 = 0),
  type text NOT NULL CHECK (type IN ('gioco','lezione','torneo','manutenzione')),
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  cat text NOT NULL CHECK (cat IN ('socio','esterno')),
  price int NOT NULL CHECK (price >= 0),
  pl jsonb NOT NULL,
  st text NOT NULL DEFAULT 'ok' CHECK (st IN ('ok','assente','tardiva','annullata')),
  series text,
  user_id int REFERENCES users,
  rev int NOT NULL DEFAULT 1,
  CHECK (start_min + dur <= 1440),
  -- Il database stesso rifiuta due prenotazioni sovrapposte sullo stesso campo.
  CONSTRAINT no_overlap EXCLUDE USING gist (
    court WITH =, date WITH =, int4range(start_min, start_min + dur) WITH &&
  ) WHERE (st IN ('ok','assente'))
);
CREATE INDEX ON bookings (date);
CREATE INDEX ON bookings (series) WHERE series IS NOT NULL;
CREATE INDEX ON bookings (user_id) WHERE user_id IS NOT NULL;
CREATE TABLE payments (
  id serial PRIMARY KEY,
  booking_id int NOT NULL REFERENCES bookings,
  player int NOT NULL,
  amount int NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  user_id int NOT NULL REFERENCES users
);
CREATE INDEX ON payments (at);
CREATE TABLE audit (
  id serial PRIMARY KEY,
  op uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  user_id int REFERENCES users,
  action text NOT NULL,
  booking_id int REFERENCES bookings,
  before jsonb,
  after jsonb
);
CREATE INDEX ON audit (booking_id);
CREATE INDEX ON audit (op);
`, `
-- Anagrafica: solo nome e cognome sono obbligatori, il resto si può completare dopo.
CREATE TABLE people (
  id serial PRIMARY KEY,
  surname text NOT NULL,
  name text NOT NULL,
  sex text NOT NULL DEFAULT '' CHECK (sex IN ('','M','F')),
  birth date,
  birth_code text NOT NULL DEFAULT '',
  birth_place text NOT NULL DEFAULT '',
  cf text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  search text NOT NULL,
  rev int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX people_cf ON people (cf) WHERE cf <> '';
`, `
ALTER TABLE people
  ADD COLUMN address text NOT NULL DEFAULT '',
  ADD COLUMN cap text NOT NULL DEFAULT '',
  ADD COLUMN city text NOT NULL DEFAULT '',
  ADD COLUMN prov text NOT NULL DEFAULT '';
-- Se la persona viene eliminata la prenotazione resta, con il nome scritto allora.
ALTER TABLE bookings ADD COLUMN person_id int REFERENCES people ON DELETE SET NULL;
CREATE INDEX ON bookings (person_id) WHERE person_id IS NOT NULL;
`, `
CREATE TABLE card_types (
  id serial PRIMARY KEY,
  name text NOT NULL,
  price int NOT NULL CHECK (price >= 0),
  expires date NOT NULL, -- tutte le tessere di questo tipo scadono quel giorno
  active boolean NOT NULL DEFAULT true
);
-- Tessere vendute. Nome, prezzo e scadenza sono quelli del giorno della vendita. È socio chi ne ha una valida oggi.
CREATE TABLE memberships (
  id serial PRIMARY KEY,
  person_id int REFERENCES people ON DELETE SET NULL,
  type_id int NOT NULL REFERENCES card_types,
  name text NOT NULL,
  price int NOT NULL CHECK (price >= 0),
  start_date date NOT NULL,
  end_date date NOT NULL,
  st text NOT NULL DEFAULT 'ok' CHECK (st IN ('ok','annullata')),
  user_id int NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  CONSTRAINT one_card EXCLUDE USING gist (person_id WITH =, daterange(start_date, end_date, '[]') WITH &&) WHERE (st = 'ok')
);
-- Ogni incasso riguarda una prenotazione oppure una tessera.
ALTER TABLE payments
  ALTER COLUMN booking_id DROP NOT NULL,
  ALTER COLUMN player DROP NOT NULL,
  ADD COLUMN membership_id int REFERENCES memberships,
  ADD CONSTRAINT one_reason CHECK (num_nonnulls(booking_id, membership_id) = 1);
`, `
-- L'accesso di un giocatore può indicare la sua scheda: la tariffa segue la tessera e users.cat non si usa più.
ALTER TABLE users ADD COLUMN person_id int CONSTRAINT users_person_fk REFERENCES people ON DELETE SET NULL;
CREATE UNIQUE INDEX users_person ON users (person_id) WHERE person_id IS NOT NULL;
`, `
-- Tennis: tariffe del doppio separate. Partono uguali a quelle in uso, così nessun prezzo cambia finché il gestore non le scrive.
UPDATE config SET data = jsonb_set(data, '{sp,tennis}', jsonb_build_object(
  'dgs', data#>'{sp,tennis,gs}', 'dge', data#>'{sp,tennis,ge}', 'dss', data#>'{sp,tennis,ss}', 'dse', data#>'{sp,tennis,se}') || (data#>'{sp,tennis}'));
`, `
-- I posti non assegnati, prima "Giocatore 2", ora sono vuoti: si mostra il nome di chi ha prenotato.
UPDATE bookings SET pl = (SELECT jsonb_agg(CASE WHEN i > 1 AND p->>'n' ~ '^Giocatore [0-9]+$' THEN p || '{"n":""}' ELSE p END ORDER BY i)
  FROM jsonb_array_elements(pl) WITH ORDINALITY AS t(p, i)) WHERE pl::text LIKE '%"Giocatore %';
`, `
-- Orari di sabato e domenica separati. Partono uguali a quelli in uso, così nulla cambia finché il gestore non li scrive.
UPDATE config SET data = jsonb_build_object('wopen', data->'open', 'wclose', data->'close') || data;
`, `
-- Le lezioni non hanno tariffa né quote: si segna solo se sono state pagate.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS paid boolean NOT NULL DEFAULT false CHECK (NOT paid OR type = 'lezione');
`, `
-- Le due aziende del circolo: quella fiscale (frequentatori) e quella non fiscale (soci). Il logo è sempre un PNG.
CREATE TABLE IF NOT EXISTS companies (
  id text PRIMARY KEY CHECK (id IN ('fiscale','soci')),
  data jsonb NOT NULL DEFAULT '{}',
  logo bytea,
  logo_v text -- cambia con il logo, così il browser può tenerne una copia
);
INSERT INTO companies (id) VALUES ('fiscale'), ('soci') ON CONFLICT DO NOTHING;
`, `
-- Ogni incasso è di una delle due aziende. Quelli già fatti si assegnano con la stessa regola dei nuovi (companyOf in api.js).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS company text REFERENCES companies;
UPDATE payments SET company = 'soci' WHERE company IS NULL AND membership_id IS NOT NULL;
UPDATE payments y SET company = CASE WHEN CASE WHEN s.person IS NULL THEN s.cat = 'socio'
    ELSE EXISTS (SELECT 1 FROM memberships m WHERE m.person_id = s.person AND m.st = 'ok' AND s.date BETWEEN m.start_date AND m.end_date) END THEN 'soci' ELSE 'fiscale' END
  FROM (SELECT p.id, b.date, CASE WHEN o.other THEN (b.pl->p.player->>'p')::int ELSE b.person_id END AS person, CASE WHEN o.other THEN 'esterno' ELSE b.cat END AS cat
    FROM payments p JOIN bookings b ON b.id = p.booking_id, LATERAL (SELECT p.player > 0 AND coalesce(b.pl->p.player->>'n', '') <> '' AS other) o) s
  WHERE s.id = y.id AND y.company IS NULL;
ALTER TABLE payments ALTER COLUMN company SET NOT NULL;
CREATE INDEX IF NOT EXISTS payments_booking ON payments (booking_id) WHERE booking_id IS NOT NULL;
`, `
-- Luce: quanto pesa nel prezzo. light_set = scelta della segreteria, vuota se decide l'orario. Le prenotazioni già fatte seguono l'orario.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS light int NOT NULL DEFAULT 0 CHECK (light >= 0), ADD COLUMN IF NOT EXISTS light_set boolean;
UPDATE bookings b SET light = least(b.price, round((c.data#>>ARRAY['sp', b.sport, 'l'])::numeric * 100)::int)
  FROM config c WHERE b.type = 'gioco' AND b.light = 0 AND b.light_set IS NULL AND b.start_min + b.dur > (c.data->>'luci')::int;
`, `
-- Articoli in vendita. Quelli venduti stanno nel posto del giocatore (bookings.pl, voce art) con nome e prezzo di quel momento.
CREATE TABLE IF NOT EXISTS articles (
  id serial PRIMARY KEY,
  name text NOT NULL,
  price int NOT NULL CHECK (price > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS articles_name ON articles (lower(name));
`, `
-- Vendite del Proshop, senza prenotazione: si incassano subito. items ha la stessa forma di art in bookings.pl.
CREATE TABLE IF NOT EXISTS sales (
  id serial PRIMARY KEY,
  key uuid NOT NULL UNIQUE, -- scelta dalla pagina: ripetere l'invio dopo un errore di rete non vende due volte
  person_id int REFERENCES people ON DELETE SET NULL, -- chi compra, se indicato
  items jsonb NOT NULL,
  total int NOT NULL CHECK (total > 0),
  company text NOT NULL REFERENCES companies,
  st text NOT NULL DEFAULT 'ok' CHECK (st IN ('ok','annullata')),
  user_id int NOT NULL REFERENCES users,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sales_at ON sales (at);
-- Ogni incasso riguarda una prenotazione, una tessera o una vendita del Proshop.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS sale_id int REFERENCES sales, DROP CONSTRAINT IF EXISTS one_reason;
ALTER TABLE payments ADD CONSTRAINT one_reason CHECK (num_nonnulls(booking_id, membership_id, sale_id) = 1);
`, `
-- Conto crediti: il saldo di una persona è la somma di amount. Una ricarica vale quanto pagato più lo sconto in regalo, tenuti separati.
CREATE TABLE IF NOT EXISTS credit_moves (
  id serial PRIMARY KEY,
  key uuid NOT NULL UNIQUE, -- come in sales: ripetere l'invio non ricarica due volte
  person_id int REFERENCES people ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('ricarica')),
  amount int NOT NULL,
  paid int NOT NULL DEFAULT 0,
  bonus int NOT NULL DEFAULT 0,
  pct double precision NOT NULL DEFAULT 0, -- percentuale di quel momento
  company text NOT NULL REFERENCES companies,
  user_id int NOT NULL REFERENCES users,
  at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'ricarica' OR (paid > 0 AND bonus >= 0 AND amount = paid + bonus))
);
CREATE INDEX IF NOT EXISTS credit_moves_person ON credit_moves (person_id, id);
-- Ogni incasso riguarda una prenotazione, una tessera, una vendita del Proshop o una ricarica del conto.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS credit_id int REFERENCES credit_moves, DROP CONSTRAINT IF EXISTS one_reason;
ALTER TABLE payments ADD CONSTRAINT one_reason CHECK (num_nonnulls(booking_id, membership_id, sale_id, credit_id) = 1);
-- Nessuno sconto finché il gestore non lo scrive.
UPDATE config SET data = '{"credit":{"pct":0,"who":"soci"}}' || data;
`, `
-- Il credito si spende (uso, amount negativo) in una prenotazione o nel Proshop, e nelle prenotazioni può tornare sul conto (storno).
-- Non passa da payments: il denaro è già stato incassato con la ricarica. In bookings.pl la voce cr è la parte di paid pagata così.
ALTER TABLE credit_moves
  ADD COLUMN IF NOT EXISTS booking_id int REFERENCES bookings,
  ADD COLUMN IF NOT EXISTS player int,
  ADD COLUMN IF NOT EXISTS sale_id int REFERENCES sales,
  ALTER COLUMN company DROP NOT NULL, -- solo le ricariche sono un incasso
  DROP CONSTRAINT IF EXISTS credit_moves_kind_check,
  DROP CONSTRAINT IF EXISTS credit_moves_reason;
ALTER TABLE credit_moves
  ADD CONSTRAINT credit_moves_kind_check CHECK (kind IN ('ricarica','uso','storno')),
  ADD CONSTRAINT credit_moves_reason CHECK (CASE kind WHEN 'ricarica' THEN company IS NOT NULL AND num_nonnulls(booking_id, sale_id) = 0
    ELSE paid = 0 AND bonus = 0 AND num_nonnulls(booking_id, sale_id) = 1 AND num_nonnulls(booking_id, player) <> 1 AND (amount < 0) = (kind = 'uso') AND amount <> 0 END);
CREATE INDEX IF NOT EXISTS credit_moves_booking ON credit_moves (booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS credit_moves_sale ON credit_moves (sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS credit_moves_at ON credit_moves (at);
`, `
-- Prenotazioni continuative: anche corsi e chiusure, con il nome che si legge sul tabellone e senza importo.
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_type_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_type_check CHECK (type IN ('gioco','lezione','torneo','manutenzione','corso','chiusura'));
`, `
-- Maestri. Chi viene tolto dall'elenco resta qui, non attivo: le sue lezioni già prenotate mantengono il nome.
CREATE TABLE IF NOT EXISTS coaches (
  id serial PRIMARY KEY,
  surname text NOT NULL,
  name text NOT NULL,
  sports text[] NOT NULL CHECK (cardinality(sports) > 0),
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS coaches_name ON coaches (lower(surname), lower(name)) WHERE active;
-- Chi prende la lezione sta in pl, con la sua categoria (cat) e la sua tariffa (c). Un maestro non può tenere due lezioni insieme.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS coach_id int REFERENCES coaches;
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS coach_busy;
ALTER TABLE bookings ADD CONSTRAINT coach_busy EXCLUDE USING gist (
  coach_id WITH =, date WITH =, int4range(start_min, start_min + dur) WITH &&) WHERE (st IN ('ok','assente'));
-- Nessuna lezione si può prenotare finché il gestore non scrive le tariffe.
UPDATE config SET data = jsonb_build_object('les', (SELECT jsonb_object_agg(k, '{"socio":[0,0,0,0],"esterno":[0,0,0,0]}'::jsonb) FROM unnest(ARRAY['tennis','padel','calcio','squash']) k)) || data;
`, `
-- Scontrini del registratore telematico, solo per gli incassi dell'azienda fiscale. Una riga è un documento.
-- stampa e annullo = mandato al registratore, esito non ancora noto: si chiarisce a mano, mai riprovando da soli.
CREATE TABLE IF NOT EXISTS receipts (
  id serial PRIMARY KEY,
  booking_id int REFERENCES bookings,
  sale_id int REFERENCES sales,
  credit_id int REFERENCES credit_moves,
  lines jsonb NOT NULL, -- [{k: voce, t: descrizione, q: quanti, c: prezzo di uno, rep: reparto, i: posto}]
  total int NOT NULL CHECK (total > 0),
  card int NOT NULL CHECK (card BETWEEN 0 AND total), -- parte pagata con carta
  st text NOT NULL DEFAULT 'stampa' CHECK (st IN ('stampa','emesso','annullo','annullato')),
  serial text NOT NULL, z int, n int, date date, -- matricola, chiusura, progressivo e giorno: servono per annullarlo
  user_id int NOT NULL REFERENCES users,
  at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(booking_id, sale_id, credit_id) = 1),
  CHECK (st = 'stampa' OR num_nonnulls(z, n, date) = 3)
);
CREATE UNIQUE INDEX IF NOT EXISTS receipts_number ON receipts (serial, date, z, n) WHERE z IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipts_booking ON receipts (booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipts_sale ON receipts (sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipts_credit ON receipts (credit_id) WHERE credit_id IS NOT NULL;
-- fisc = incasso che vuole lo scontrino. Quelli fatti prima di attivare il registratore non lo chiedono.
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS method text CHECK (method IN ('contanti','carta')),
  ADD COLUMN IF NOT EXISTS fisc boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS receipt_id int REFERENCES receipts;
CREATE INDEX IF NOT EXISTS payments_todo ON payments (booking_id, player) WHERE fisc AND receipt_id IS NULL;
CREATE INDEX IF NOT EXISTS payments_receipt ON payments (receipt_id) WHERE receipt_id IS NOT NULL;
UPDATE config SET data = '{"doc":{"on":false,"ip":"","tls":false,"serial":"","dep":{"campo":0,"lezioni":0,"articoli":0,"ricariche":0}}}' || data;
`, `
-- Bilancio: quanta parte dell'incasso di una prenotazione è per gli articoli. Il resto è del campo o della lezione.
-- Negli incassi già fatti si ricava da come sta ora il posto: prima la quota, poi gli articoli.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS art int NOT NULL DEFAULT 0;
WITH seat AS (
  SELECT b.id, (t.i - 1)::int AS i, (t.p->>'paid')::int AS paid,
    (SELECT coalesce(sum((x->>'c')::int * (x->>'q')::int), 0)::int FROM jsonb_array_elements(coalesce(t.p->'art', '[]')) x) AS art,
    CASE WHEN b.st = 'annullata' THEN 0 WHEN b.type = 'lezione' THEN coalesce((t.p->>'c')::int, 0)
      ELSE b.price / jsonb_array_length(b.pl) + (t.i - 1 < b.price % jsonb_array_length(b.pl))::int END AS quota
  FROM bookings b, jsonb_array_elements(b.pl) WITH ORDINALITY AS t(p, i) WHERE b.pl::text LIKE '%"art"%'
), run AS (
  SELECT y.id, y.amount, sum(y.amount) OVER w AS upto, sum(y.amount) OVER (PARTITION BY y.booking_id, y.player) - least(sum(y.amount) OVER (PARTITION BY y.booking_id, y.player), greatest(0, least(s.art, s.paid - s.quota))) AS court
  FROM payments y JOIN seat s ON s.id = y.booking_id AND s.i = y.player WHERE y.company = 'fiscale'
  WINDOW w AS (PARTITION BY y.booking_id, y.player ORDER BY y.id)
)
UPDATE payments y SET art = r.amount - (least(r.upto, r.court) - least(r.upto - r.amount, r.court)) FROM run r WHERE r.id = y.id;
`, `
-- Attività sociali (tornei, gite...) e iscrizioni. Il costo di un'iscrizione è quello del giorno in cui si fa; quanto è pagato è la somma dei suoi payments e del credito speso (credit_moves).
CREATE TABLE IF NOT EXISTS activities (
  id serial PRIMARY KEY,
  name text NOT NULL,
  start_date date, -- le date sono facoltative; un'attività di un giorno solo non ha end_date
  end_date date,
  price int NOT NULL CHECK (price >= 0),
  members boolean NOT NULL, -- riservata ai soci
  active boolean NOT NULL DEFAULT true, -- iscrizioni aperte
  CHECK (end_date IS NULL OR end_date > start_date AND start_date IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS enrolments (
  id serial PRIMARY KEY,
  activity_id int NOT NULL REFERENCES activities,
  person_id int REFERENCES people ON DELETE SET NULL,
  price int NOT NULL CHECK (price >= 0),
  st text NOT NULL DEFAULT 'ok' CHECK (st IN ('ok','annullata')),
  user_id int NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS enrolments_once ON enrolments (activity_id, person_id) WHERE st = 'ok';
CREATE INDEX IF NOT EXISTS enrolments_person ON enrolments (person_id) WHERE person_id IS NOT NULL;
-- Ogni incasso, e ogni scontrino, può riguardare anche un'iscrizione.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS enrolment_id int REFERENCES enrolments, DROP CONSTRAINT IF EXISTS one_reason;
ALTER TABLE payments ADD CONSTRAINT one_reason CHECK (num_nonnulls(booking_id, membership_id, sale_id, credit_id, enrolment_id) = 1);
CREATE INDEX IF NOT EXISTS payments_enrolment ON payments (enrolment_id) WHERE enrolment_id IS NOT NULL;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS enrolment_id int REFERENCES enrolments, DROP CONSTRAINT IF EXISTS receipts_check1, DROP CONSTRAINT IF EXISTS receipts_reason;
ALTER TABLE receipts ADD CONSTRAINT receipts_reason CHECK (num_nonnulls(booking_id, sale_id, credit_id, enrolment_id) = 1);
CREATE INDEX IF NOT EXISTS receipts_enrolment ON receipts (enrolment_id) WHERE enrolment_id IS NOT NULL;
-- Un'iscrizione si può pagare anche con il credito.
ALTER TABLE credit_moves ADD COLUMN IF NOT EXISTS enrolment_id int REFERENCES enrolments, DROP CONSTRAINT IF EXISTS credit_moves_reason;
ALTER TABLE credit_moves ADD CONSTRAINT credit_moves_reason CHECK (CASE kind WHEN 'ricarica' THEN company IS NOT NULL AND num_nonnulls(booking_id, sale_id, enrolment_id) = 0
  ELSE paid = 0 AND bonus = 0 AND num_nonnulls(booking_id, sale_id, enrolment_id) = 1 AND num_nonnulls(booking_id, player) <> 1 AND (amount < 0) = (kind = 'uso') AND amount <> 0 END);
CREATE INDEX IF NOT EXISTS credit_moves_enrolment ON credit_moves (enrolment_id) WHERE enrolment_id IS NOT NULL;
-- Il reparto delle iscrizioni va scritto dal gestore: l'aliquota può essere diversa da quella dei campi.
UPDATE config SET data = jsonb_set(data, '{doc,dep}', '{"attivita":0}' || (data#>'{doc,dep}'));
`, `
-- Corsi configurati dal gestore. lengths = ciò che si può scegliere: il corso intero e gli eventuali periodi, ognuno con prezzi e rate (checkCourse in rules.js).
CREATE TABLE IF NOT EXISTS courses (
  id serial PRIMARY KEY,
  name text NOT NULL,
  sport text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  freqs int[] NOT NULL CHECK (cardinality(freqs) > 0), -- volte alla settimana
  lengths jsonb NOT NULL,
  CHECK (end_date > start_date)
);
`, `
-- Iscrizioni ai corsi. Periodo, frequenza e rate sono quelli del giorno dell'iscrizione, anche se poi il corso cambia.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true; -- iscrizioni aperte
CREATE TABLE IF NOT EXISTS course_enrolments (
  id serial PRIMARY KEY,
  course_id int NOT NULL REFERENCES courses,
  person_id int REFERENCES people ON DELETE SET NULL,
  name text NOT NULL, -- corso intero o nome del periodo
  start_date date NOT NULL,
  end_date date NOT NULL,
  freq int NOT NULL, -- volte alla settimana
  st text NOT NULL DEFAULT 'ok' CHECK (st IN ('ok','annullata')),
  user_id int NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Due periodi diversi dello stesso corso sì, due volte lo stesso no.
  CONSTRAINT course_once EXCLUDE USING gist (course_id WITH =, person_id WITH =, daterange(start_date, end_date, '[]') WITH &&) WHERE (st = 'ok')
);
CREATE INDEX IF NOT EXISTS course_enrolments_person ON course_enrolments (person_id) WHERE person_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS course_rates (
  id serial PRIMARY KEY,
  enrolment_id int NOT NULL REFERENCES course_enrolments,
  due date NOT NULL,
  amount int NOT NULL CHECK (amount >= 0)
);
CREATE INDEX IF NOT EXISTS course_rates_enrolment ON course_rates (enrolment_id);
-- Ogni incasso, e ogni uso del credito, può riguardare anche la rata di un corso. I corsi sono solo per i soci: niente scontrino.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS rate_id int REFERENCES course_rates, DROP CONSTRAINT IF EXISTS one_reason;
ALTER TABLE payments ADD CONSTRAINT one_reason CHECK (num_nonnulls(booking_id, membership_id, sale_id, credit_id, enrolment_id, rate_id) = 1);
CREATE INDEX IF NOT EXISTS payments_rate ON payments (rate_id) WHERE rate_id IS NOT NULL;
ALTER TABLE credit_moves ADD COLUMN IF NOT EXISTS rate_id int REFERENCES course_rates, DROP CONSTRAINT IF EXISTS credit_moves_reason;
ALTER TABLE credit_moves ADD CONSTRAINT credit_moves_reason CHECK (CASE kind WHEN 'ricarica' THEN company IS NOT NULL AND num_nonnulls(booking_id, sale_id, enrolment_id, rate_id) = 0
  ELSE paid = 0 AND bonus = 0 AND num_nonnulls(booking_id, sale_id, enrolment_id, rate_id) = 1 AND num_nonnulls(booking_id, player) <> 1 AND (amount < 0) = (kind = 'uso') AND amount <> 0 END);
CREATE INDEX IF NOT EXISTS credit_moves_rate ON credit_moves (rate_id) WHERE rate_id IS NOT NULL;
`, `
-- Turni fissi per le prenotazioni dei giocatori, decisi dal gestore.
UPDATE config SET data = '{"slots":[]}' || data;
`, `
-- Codici inviati per email a chi si registra. Se ne conserva solo l'impronta, fino all'uso o alla scadenza.
CREATE TABLE IF NOT EXISTS email_codes (
  email text PRIMARY KEY,
  hash text NOT NULL,
  tries int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL
);
`, `
-- Rettifica del credito fatta a mano dal gestore, in più o in meno, con la sua descrizione. Non è un incasso né un pagamento.
ALTER TABLE credit_moves
  ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '',
  DROP CONSTRAINT IF EXISTS credit_moves_kind_check,
  DROP CONSTRAINT IF EXISTS credit_moves_reason;
ALTER TABLE credit_moves
  ADD CONSTRAINT credit_moves_kind_check CHECK (kind IN ('ricarica','uso','storno','rettifica')),
  ADD CONSTRAINT credit_moves_reason CHECK (CASE kind WHEN 'ricarica' THEN company IS NOT NULL AND num_nonnulls(booking_id, sale_id, enrolment_id, rate_id) = 0
    WHEN 'rettifica' THEN company IS NULL AND paid = 0 AND bonus = 0 AND amount <> 0 AND note <> '' AND num_nonnulls(booking_id, player, sale_id, enrolment_id, rate_id) = 0
    ELSE paid = 0 AND bonus = 0 AND num_nonnulls(booking_id, sale_id, enrolment_id, rate_id) = 1 AND num_nonnulls(booking_id, player) <> 1 AND (amount < 0) = (kind = 'uso') AND amount <> 0 END);
`, `
-- Descrizione dei campi per i giocatori: superficie, coperto o scoperto, luci comprese o a parte.
UPDATE config SET data = '{"about":{}}' || data;
`, `
-- I campi stanno nella configurazione del circolo, con i loro sport e in ordine: prima lì c'era solo il nome. Quelli che c'erano restano, con lo stesso codice.
UPDATE config SET data = jsonb_set(data, '{courts}', (
  SELECT jsonb_agg(jsonb_build_object('id', c.id, 'n', coalesce(data->'courts'->>c.id, c.n), 'sp', c.sp) ORDER BY c.i)
  FROM (VALUES (1, 't1', 'Tennis 1', '["tennis"]'::jsonb), (2, 't2', 'Tennis 2', '["tennis"]'), (3, 'm1', 'Multisport 1', '["tennis","calcio"]'), (4, 'm2', 'Multisport 2', '["tennis","calcio"]'),
    (5, 'p1', 'Padel 1', '["padel"]'), (6, 'p2', 'Padel 2', '["padel"]'), (7, 'p3', 'Padel 3', '["padel"]'), (8, 's1', 'Squash', '["squash"]')) c(i, id, n, sp)))
  WHERE jsonb_typeof(data->'courts') = 'object';
`, `
-- Chi gestisce TheClub: è un gestore che in più decide i campi del circolo. Per ora non lo è nessun accesso, e dalle pagine non si assegna: arriverà con la pagina di TheClub.
ALTER TABLE users ADD COLUMN IF NOT EXISTS super boolean NOT NULL DEFAULT false CHECK (NOT super OR role = 'gestore');
`, `
-- Foto del circolo, sempre JPEG: fa da sfondo nell'elenco dei circoli. La sua versione è in config (photo), così chi ha la pagina aperta la vede cambiare.
CREATE TABLE IF NOT EXISTS club_photo (id int PRIMARY KEY CHECK (id = 1), jpg bytea NOT NULL);
`, `
-- Chi si registra ha i suoi dati solo in TheClub (profile), finché non prenota: allora passano nella scheda del circolo e profile si svuota.
-- asked: ha provato a prenotare, accettando di condividere i dati, ma la segreteria deve prima collegare la sua scheda.
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile jsonb, ADD COLUMN IF NOT EXISTS asked boolean NOT NULL DEFAULT false;
`, `
-- Il conto crediti è solo per i soci: lo sconto non si può più dare anche ai frequentatori. Il credito già caricato resta di chi ce l'ha.
UPDATE config SET data = data #- '{credit,who}';
`, tidyPeople, `
-- Le chiusure erano solo giorni interi: ora hanno primo e ultimo giorno e, se non durano tutto il giorno, le ore.
UPDATE config SET data = jsonb_set(data, '{closed}', (SELECT coalesce(jsonb_agg(CASE jsonb_typeof(x) WHEN 'string' THEN jsonb_build_object('id', n, 'from', x, 'to', x) ELSE x END ORDER BY n), '[]')
  FROM jsonb_array_elements(data->'closed') WITH ORDINALITY AS t (x, n)));
`, `
-- Calcio a 5: una quota unica al posto di dieci. Le prenotazioni già fatte si adeguano solo se nessuno ha mai pagato e non ci sono altri nomi né articoli: le altre restano com'erano.
UPDATE bookings b SET pl = jsonb_build_array(b.pl->0), rev = rev + 1
  WHERE b.sport = 'calcio' AND b.type = 'gioco' AND jsonb_array_length(b.pl) > 1
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(b.pl) WITH ORDINALITY AS t(p, i) WHERE (t.p->>'paid')::int <> 0 OR t.p ? 'art' OR t.i > 1 AND coalesce(t.p->>'n', '') <> '')
    AND NOT EXISTS (SELECT 1 FROM payments y WHERE y.booking_id = b.id) AND NOT EXISTS (SELECT 1 FROM credit_moves m WHERE m.booking_id = b.id);
`, `
-- Tariffa concordata per una prenotazione continuativa, senza la luce. Vuota: vale quella base del circolo.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS rate int CHECK (rate >= 0);
`, `
-- I circoli di TheClub, con il loro abbonamento. Per ora c'è solo quello di questa installazione: nome, campi e aziende stanno nelle sue tabelle.
CREATE TABLE IF NOT EXISTS clubs (id serial PRIMARY KEY, sub_start date, sub_end date, CHECK (sub_end > sub_start));
INSERT INTO clubs (sub_start) SELECT NULL WHERE NOT EXISTS (SELECT 1 FROM clubs);
-- Quando i dati di un utente sono passati al circolo (SHARED in api.js).
CREATE INDEX IF NOT EXISTS audit_shared ON audit (user_id) WHERE action IN ('dati condivisi alla prima prenotazione', 'persona inserita alla prima prenotazione');
`, `
-- Copia dei dati di chi si registra, che resta a TheClub anche dopo la prima prenotazione (profile dice solo se devono ancora passare al circolo).
ALTER TABLE users ADD COLUMN IF NOT EXISTS data jsonb;
UPDATE users SET data = profile WHERE data IS NULL AND profile IS NOT NULL;
-- Per chi ha già prenotato si riprendono dalla scheda del circolo, se c'è ancora. Chi ha un accesso creato dalla segreteria non ha mai dato i suoi dati a TheClub: resta senza.
UPDATE users u SET data = jsonb_build_object('surname', p.surname, 'name', p.name, 'sex', p.sex, 'birth', p.birth, 'birth_code', p.birth_code, 'birth_place', p.birth_place, 'address', p.address, 'cap', p.cap, 'city', p.city, 'prov', p.prov,
    'email', u.login, 'phone', p.phone, 'cf', p.cf, 'search', p.search)
  FROM people p WHERE p.id = u.person_id AND u.data IS NULL AND u.role = 'giocatore' AND u.login LIKE '%@%' AND EXISTS (SELECT 1 FROM audit a WHERE a.user_id = u.id
    AND a.action IN ('persona registrata da sola', 'persona già in anagrafica, registrata da sola', 'dati condivisi alla prima prenotazione', 'persona inserita alla prima prenotazione'));
-- Prima della PR 61 i dati passavano al circolo già alla registrazione.
DROP INDEX IF EXISTS audit_shared;
CREATE INDEX audit_shared ON audit (user_id) WHERE action IN ('persona registrata da sola', 'dati condivisi alla prima prenotazione', 'persona inserita alla prima prenotazione');
`, `
-- Sport che interessano al giocatore, uguali in ogni circolo. Vuoto: non ha scelto, e li vede tutti.
ALTER TABLE users ADD COLUMN IF NOT EXISTS sports text[] NOT NULL DEFAULT '{}';
`, `
-- Tappabuchi: spento finché il circolo non lo attiva.
UPDATE config SET data = '{"fill":false}' || data;
`];

/** Le schede inserite prima della regola sulla forma dei dati (cf.js) si sistemano tutte insieme, con le prenotazioni da oggi in poi. */
async function tidyPeople(c) {
  const full = p => `${p.surname} ${p.name}`;
  for (const p of (await c.query('SELECT id, surname, name, cf, email, phone FROM people ORDER BY id FOR UPDATE')).rows) {
    const n = { ...p, surname: CF.properName(p.surname), name: CF.properName(p.name), email: CF.mail(p.email), phone: CF.tel(p.phone) };
    if (['surname', 'name', 'email', 'phone'].every(k => n[k] === p[k])) continue;
    await c.query('UPDATE people SET surname = $2, name = $3, email = $4, phone = $5, search = $6, rev = rev + 1 WHERE id = $1', [p.id, n.surname, n.name, n.email, n.phone, CF.searchText(n)]);
    const bs = (await c.query(`SELECT id, name, phone, person_id, pl FROM bookings WHERE (person_id = $1 OR pl @> $3) AND date >= $2 AND st = 'ok' FOR UPDATE`, [p.id, today(), JSON.stringify([{ p: p.id }])])).rows;
    for (const b of bs) {
      const his = b.person_id === p.id, pl = b.pl.map((x, i) => x.p === p.id || his && !i ? { ...x, n: full(n) } : x);
      await c.query('UPDATE bookings SET name = $2, phone = $3, pl = $4, rev = rev + 1 WHERE id = $1', [b.id, b.name.replace(full(p), () => full(n)), his ? CF.tel(b.phone) : b.phone, JSON.stringify(pl)]);
    }
  }
  for (const u of (await c.query('SELECT id, name, phone FROM users')).rows) await c.query('UPDATE users SET name = $2, phone = $3 WHERE id = $1', [u.id, CF.properName(u.name), CF.tel(u.phone)]);
  // Due maestri attivi non possono avere lo stesso nome: se succedesse, quello resta com'è.
  for (const k of (await c.query('SELECT id, surname, name FROM coaches')).rows) await c.query(`UPDATE coaches SET surname = $2, name = $3 WHERE id = $1
    AND NOT EXISTS (SELECT 1 FROM coaches WHERE id <> $1 AND active AND lower(surname) = lower($2) AND lower(name) = lower($3))`, [k.id, CF.properName(k.surname), CF.properName(k.name)]);
}

export function connect(url) {
  const pool = new pg.Pool({ connectionString: url, max: 8 });
  pool.on('error', e => console.error('Connessione al database persa:', e.message));
  return pool;
}

export async function tx(pool, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

export async function migrate(pool) {
  await tx(pool, async c => {
    await c.query('SELECT pg_advisory_xact_lock(727001)');
    await c.query('CREATE TABLE IF NOT EXISTS schema_version (v int NOT NULL)');
    const v = (await c.query('SELECT coalesce(max(v), 0) AS v FROM schema_version')).rows[0].v;
    for (let i = v; i < MIGRATIONS.length; i++) {
      if (typeof MIGRATIONS[i] === 'function') await MIGRATIONS[i](c); else await c.query(MIGRATIONS[i]);
      await c.query('INSERT INTO schema_version VALUES ($1)', [i + 1]);
    }
    await c.query('INSERT INTO config VALUES (1, $1) ON CONFLICT DO NOTHING', [defaultConfig()]);
  });
}
