# Data Sharing Solution Providers: dienstencatalogus

Webportal waarin aanbieders van technologie voor data delen hun diensten zichtbaar maken, ingedeeld volgens het **Data Space Services Model**, gefaciliteerd door CoE-DSC.

- Openbaar deel: services model, dienstpagina's met vergelijkingstabel, aanbieders, matrix, zoeken, contentpagina's.
- Open data: `/catalogue.json`, `/services.json`, `/schema/offering/v1.json` (CC BY 4.0, CORS open).
- Aanbiedersdeel (`/portaal`): inloggen met een inloglink, profiel en aanbod bewerken (route B), voorbeeld, publiceren, eigen bestand downloaden of inlezen, collega's uitnodigen, validator met URL-test.
- Route A (`/portaal/bron`): de aanbieder registreert de URL van een eigen bestand; de catalogus haalt het dagelijks op (of direct met "Nu verversen") en publiceert elke geldige versie. Een ongeldige of onbereikbare versie laat de vorige staan.
- Beheer (`/portaal/beheer`, alleen voor beheerders; anderen krijgen 404):
  - **Deelnemers:** registreren na ondertekening van de MoU, eerste gebruiker en beheerders uitnodigen, toegang intrekken, tijdelijk verbergen met een reden, deelname beëindigen.
  - **Bronnen:** afwijkende domeinen goedkeuren, bronnen volgen die al 30 dagen niet lukken.
  - **Referentiedata:** nieuwe versie van het services model inlezen met een droge run, de lijst met standaarden, en kandidaat-standaarden die aanbieders noemen maar nog niet op de lijst staan.
  - **Logboek:** alle beheer- en publicatieacties, doorzoekbaar.

  De beheerder kan de inhoud van een aanbieder niet bewerken. Zie [docs/plan/PLAN.md](docs/plan/PLAN.md).

## Stand van zaken

| Mijlpaal | Inhoud | Status |
|---|---|---|
| M1 | Openbare catalogus, schema, voorbeeldbestand, open endpoints, validator (plakken) | gereed |
| M2 | Aanbiedersdeel, route B, magic-link-login, validator met URL-test | gereed |
| M3 | Route A: registreren, ophalen, valideren, statusmeldingen | gereed |
| M4 | Beheerdeel, toegankelijkheidscontrole, uitroldocumentatie | gereed |

## Techniek

TypeScript · [Astro](https://astro.build) (servermodus, Node-adapter) · PostgreSQL via Drizzle ORM · Ajv (JSON Schema 2020-12) · sharp (logo's) · Vitest.

Het openbare deel werkt zonder JavaScript, zet geen cookies en laadt niets van externe domeinen (strikte CSP). Lettertype Rubik wordt zelf gehost.

```
src/
  domain/          zuivere logica: validatie (offering/), services model (model/), neutraliteit (neutrality/)
  server/          database (db/), publiceren en modelimport (services/), openbaar leesmodel (catalogue.ts)
  pages/           Astro-routes: openbare pagina's en JSON-endpoints
  components/ layouts/ styles/ i18n/
content/pages/nl/  contentpagina's (Markdown, bewerkbaar)
data/              data-space-services.json (services model, referentiedata)
seed/              fictieve aanbieders A, B en C + voorbeeldbestand
drizzle/           SQL-migraties
tests/             unit, integratie (PGlite in geheugen) en rooktest (draaiende server)
```

Ontwerpregels om te bewaken:

1. **Eén validatiefunctie**: `validateOffering()` in `src/domain/offering/validate.ts` wordt gebruikt door route A, route B en de validator. Het schema staat in `src/domain/offering/offering-v1.schema.json`.
2. **Eén openbaar leesmodel**: alle openbare uitvoer haalt aanbieders op via `loadPublicCatalogue()` in `src/server/catalogue.ts`. Daardoor verdwijnt een beëindigde of verborgen deelnemer overal tegelijk.
3. **De aanbieder komt uit de sessie**: elke portaalpagina haalt de aanbieder uit `Astro.locals.user` (`requireProviderUser()` in `src/server/portal.ts`), nooit uit de URL of het formulier. Alleen onder `/portaal` wordt een cookie gelezen of gezet.
4. **Eén ophaalfunctie**: alles wat van internet wordt opgehaald, loopt via `safeFetch()` in `src/server/net/safe-fetch.ts` (alleen https/443, eigen DNS-toetsing in de connect-stap, max. 3 redirects, 10 s, 1 MB).

## Lokaal starten

Vereist: Node.js 22 of nieuwer. Docker is niet nodig; zonder `DATABASE_URL` gebruikt de app een ingebouwde PostgreSQL (PGlite) in `.data/pglite`.

```powershell
npm install
npm run db:setup     # migraties + services model + demo-aanbieders A, B en C
npm run dev          # http://localhost:4321
```

Inloggen op het aanbiedersdeel (`/portaal`) met de demo-gebruikers `demo@aanbieder-a.example`, `demo@aanbieder-b.example`, `demo@aanbieder-c.example` of de beheerder `beheer@dssp-demo.example`. Zonder `SMTP_URL` verschijnt de e-mail met de inloglink in de uitvoer van `npm run dev`. Met `docker compose -f compose.dev.yaml up -d` en `SMTP_URL=smtp://localhost:1025` komt hij in Mailpit (http://localhost:8025).

Opnieuw beginnen: stop de dev-server, verwijder `.data/` en draai `npm run db:setup` opnieuw. (PGlite kan maar door één proces tegelijk worden geopend: draai `db:setup` niet terwijl `dev` loopt.)

Tegen een echte PostgreSQL ontwikkelen:

```powershell
docker compose -f compose.dev.yaml up -d
$env:DATABASE_URL = "postgres://dssp:dssp@localhost:5432/dssp"; npm run db:setup; npm run dev
```

## Tests

```powershell
npm test
```

- `tests/unit`: schemavalidatie (geldige en ongeldige bestanden), semantische controles, prijsdetectie, sortering, modelimport.
- `tests/integration`: rendert de echte pagina's en endpoints tegen een gevulde database in het geheugen. Toont aan dat een beëindigde of verborgen deelnemer uit alle uitvoer verdwijnt, dat lijsten op alfabet staan, dat de toelichting op elke aanbodpagina staat, en dat een vervallen dienst claims niet stil laat verdwijnen.
- `tests/integration/portal.test.ts`: inloggen (eenmalige link, verloop, rate limit, ingetrokken gebruiker), autorisatie tussen aanbieders (een aanbieder ziet en wijzigt alleen het eigen aanbod, ook als een formulier een ander id meestuurt), de publicatieflow (concept → voorbeeld → publiceren met verklaring), gelijktijdig bewerken, inlezen, en de halfjaarlijkse herinnering.
- `tests/unit/safe-fetch.test.ts`: geblokkeerde adresbereiken (IPv4/IPv6, mapped, NAT64, 6to4, Teredo), URL-regels en DNS-rebinding, en met een nagebootste server (undici `MockAgent`): doorverwijzingen naar privé-IP's, http of een andere poort, meer dan drie doorverwijzingen, Content-Type, te groot (via Content-Length en tijdens het lezen), time-out en 304.
- `tests/unit/domains.test.ts`: domeincontrole volgens de Public Suffix List (subdomeinen toegestaan, look-alikes en github.io-buren niet) en begrensde JSON-nesting.
- `tests/integration/sources.test.ts`: route A van begin tot eind: registreren en direct publiceren, een afwijkend `registrationId`, ongeldige of onbereikbare bestanden (de vorige versie blijft staan), één e-mail per nieuwe fout, verversen hooguit één keer per minuut, goedkeuren of afwijzen van een ander domein, terug naar route B, de markering na 30 dagen met één beheerdersmelding, en de pagina's Bron en Beheer.
- `tests/integration/admin.test.ts`: het beheerdeel. Niet-beheerders krijgen 404 op elke beheerpagina (GET en POST). Verder: registreren met validatie van `{ICD}:{identifier}`, uitnodigen, intrekken (sessies vervallen), verbergen, tonen en beëindigen, geen bewerkknoppen voor inhoud, modelimport met droge run, kandidaat-standaarden en het logboekfilter.
- `tests/a11y/axe.test.ts`: axe-core (WCAG 2.2 A/AA) op elk paginatype: openbaar, aanbieder, beheer en een formulier met fouten. jsdom kan geen kleurcontrast meten; dat doet `tests/unit/contrast.test.ts`, dat de kleurparen uit `global.css` naloopt (tekst 4,5:1, randen en focus 3:1).
- `tests/smoke`: tegen een draaiende productieserver (404's, CSP, geen cookies, CSRF-controle, ETag, portaal). Met `SMOKE_LOGIN_LINK` ook de volledige inlogflow en de cookie-instellingen:

```powershell
$env:SMOKE_URL = "http://localhost:4400"
$env:SMOKE_LOGIN_LINK = docker exec dssp-smoke-app npx --no-install tsx scripts/login-link.ts --email demo@aanbieder-b.example
npx vitest run tests/smoke
```

**Toegankelijkheid handmatig nalopen** (bij grotere wijzigingen aan opmaak of formulieren):

1. Voer axe uit in de browser (bijv. de extensie axe DevTools) op de startpagina, een dienstpagina, een aanbiederspagina, de matrix, zoeken, en in het portaal op Aanbod, Bron en elke beheerpagina. Alleen in de browser meet axe ook het kleurcontrast.
2. Werk elke flow af met alleen het toetsenbord: inloggen, aanbod bewerken en publiceren, en een deelnemer registreren. Controleer of de focusring overal zichtbaar is en of de tabvolgorde logisch is.
3. Zoom naar 200% en zet het venster op 320 px breed. De pagina mag niet horizontaal scrollen; brede tabellen scrollen binnen hun eigen kader.

## Uitrollen met Docker Compose

Op een Linux-server met Docker Engine en Compose v2 en poorten 80 en 443 open. Reken op 2 GB geheugen en 10 GB schijf; de build zelf vraagt tijdelijk meer.

### 1. DNS

Maak in de zone van `coe-dsc.nl` een record voor de portal dat naar de server wijst:

```
dssp.coe-dsc.nl.   3600  IN  A      203.0.113.10        ; IPv4-adres van de server
dssp.coe-dsc.nl.   3600  IN  AAAA   2001:db8::10        ; alleen als de server IPv6 heeft
dssp.coe-dsc.nl.   3600  IN  CAA    0 issue "letsencrypt.org"   ; optioneel, als de zone CAA gebruikt
```

Zet het record vóór de eerste start: Caddy haalt het certificaat op via poort 80 en 443 en lukt dat alleen als de naam al naar deze server wijst. Controleer met `dig +short dssp.coe-dsc.nl`.

### 2. Installeren en starten

```bash
git clone https://github.com/gerardhv/dssp-portal.git && cd dssp-portal
cp .env.example .env        # vul DOMAIN en POSTGRES_PASSWORD in
docker compose up -d --build
```

| Dienst | Rol |
|---|---|
| `app` | De portal. Draait migraties bij elke start en leest bij een lege database het services model in. Read-only container, niet als root. |
| `db` | PostgreSQL 16, alleen bereikbaar op het interne netwerk. |
| `proxy` | Caddy: haalt automatisch een TLS-certificaat op (Let's Encrypt) en stuurt door naar de app. Schrijft bewust geen access log. |
| `worker` | Dagelijkse taken: route-A-bestanden ophalen en publiceren (markering "niet recent bevestigd" en één melding aan de beheerder na 30 dagen zonder succes), halfjaarlijkse herinnering aan route-B-aanbieders (markering na 30 dagen zonder reactie), opruimen van verlopen sessies, links en ophaalhistorie ouder dan 180 dagen. Heeft het `egress`-netwerk nodig om bestanden op te halen. |
| `backup` | Dagelijkse `pg_dump` naar `./backups`, bewaartermijn `BACKUP_KEEP_DAYS` (standaard 30). Kopieer deze map zelf naar een externe locatie. |

Controleer na een paar minuten met `docker compose ps` (alles `healthy` of `running`) en open `https://dssp.coe-dsc.nl`.

### 3. E-mail (SPF, DKIM, DMARC)

De portal verstuurt inloglinks, uitnodigingen, foutmeldingen bij route A en de halfjaarlijkse herinnering vanaf `noreply@coe-dsc.nl`. Beheersignalen gaan naar `ADMIN_EMAIL` (`info@coe-dsc.nl`). Gebruik een bestaande SMTP-dienst; de server verstuurt zelf geen post rechtstreeks.

1. Vul in `.env` `SMTP_URL` in (`smtps://…:465` of `smtp://…:587` met STARTTLS) en zet `MAIL_FROM=noreply@coe-dsc.nl`. Zolang `SMTP_URL` de voorbeeldwaarde heeft, verschijnen e-mails alleen in `docker compose logs app`.
2. **SPF:** neem de SMTP-dienst op in het bestaande SPF-record van `coe-dsc.nl`. Er mag maar één SPF-record zijn: voeg de `include` toe aan het bestaande record in plaats van een tweede aan te maken. Voorbeeld:
   ```
   coe-dsc.nl.  IN  TXT  "v=spf1 include:spf.protection.outlook.com include:<spf-van-smtp-dienst> -all"
   ```
3. **DKIM:** zet ondertekening voor `coe-dsc.nl` aan bij de SMTP-dienst en publiceer de sleutel die de dienst geeft (meestal een `TXT`- of `CNAME`-record onder `<selector>._domainkey.coe-dsc.nl`).
4. **DMARC:** als `coe-dsc.nl` nog geen DMARC-record heeft, begin met monitoren:
   ```
   _dmarc.coe-dsc.nl.  IN  TXT  "v=DMARC1; p=none; rua=mailto:info@coe-dsc.nl"
   ```
   Verhoog later naar `p=quarantine` als de rapporten schoon zijn.
5. **Testen:** vraag op `/portaal/inloggen` een inloglink aan voor een eigen adres en bekijk de headers van de ontvangen mail: daar moet `spf=pass`, `dkim=pass` en `dmarc=pass` staan.

### 4. Eerste beheerder

De eerste beheerder maak je op de opdrachtregel aan. Daarna gaat alles via **Beheer** in de portal: deelnemers registreren, gebruikers en andere beheerders uitnodigen, en het services model inlezen.

```bash
docker compose exec app npx tsx scripts/invite.ts --email naam@coe-dsc.nl --admin
```

Een nieuwe deelnemer staat direct in de openbare lijst (met "nog geen diensten") en vult daarna zelf profiel en aanbod in.

**Dezelfde handelingen op de opdrachtregel** (bijvoorbeeld als de portal niet bereikbaar is):

```bash
# Deelnemer registreren (na ondertekening van de MoU)
docker compose exec app npx tsx scripts/add-provider.ts --name "Organisatie B.V." --registration 0106:12345678 --website https://www.organisatie.nl --mou 1.0
# Eerste gebruiker uitnodigen (krijgt een e-mail met uitleg; daarna nodigt hij zelf collega's uit)
docker compose exec app npx tsx scripts/invite.ts --email naam@organisatie.nl --provider organisatie
# Beheerder toevoegen
docker compose exec app npx tsx scripts/invite.ts --email naam@coe-dsc.nl --admin
# Inloglink tonen voor een bestaande gebruiker (als e-mail nog niet werkt)
docker compose exec app npx tsx scripts/login-link.ts --email naam@organisatie.nl
# Services model inlezen (droge run, daarna met --apply)
docker compose exec -T app sh -c 'cat > /tmp/model.json' < nieuw-model.json
docker compose exec app npx tsx scripts/import-model.ts /tmp/model.json
```

Diensten die in een nieuwe versie van het services model ontbreken, worden nooit verwijderd. Ze krijgen de status "withdrawn". Claims die ernaar verwijzen blijven bewaard, worden niet meer openbaar getoond en geven bij het valideren de waarschuwing "verwijst naar vervallen dienst". Standaarden die een beheerder zelf heeft toegevoegd, blijven bij een import staan.

**Demo-omgeving:** zet `SEED_DEMO=true` in `.env` om de fictieve aanbieders A, B en C te laden. In productie: `false`. Aanbieder A staat op route A met een `.example`-URL die niet bestaat: de dagelijkse ronde meldt dat (één e-mail) en na 30 dagen krijgt A de markering "Niet recent bevestigd". Dat is bedoeld gedrag.

### 5. Bijwerken

```bash
cd dssp-portal
git pull
docker compose up -d --build
```

Migraties draaien automatisch bij de start van de app. Maak vóór een grote update een extra back-up (zie hieronder). Een update terugdraaien kan met `git checkout <vorige-commit>` en daarna `docker compose up -d --build`, mits er geen migratie tussen zat. Zat die er wel tussen, herstel dan ook de back-up van vóór de update.

### 6. Back-up

De dienst `backup` maakt elke dag een `pg_dump` naar `./backups/dssp-JJJJMMDD-UUMMSS.sql.gz`. Bestanden ouder dan `BACKUP_KEEP_DAYS` (standaard 30) worden verwijderd. De dumps bevatten persoonsgegevens (e-mailadressen van gebruikers): houd de map afgeschermd.

- **Buiten de server bewaren:** de map staat op dezelfde schijf als de database. Kopieer haar dagelijks naar een andere locatie, bijvoorbeeld met een cronregel op de server:
  ```
  30 3 * * *  rsync -a --delete /srv/dssp-portal/backups/ backup@opslag.example:/dssp/
  ```
- **Direct een back-up maken** (bijvoorbeeld vóór een update):
  ```bash
  docker compose exec -T db pg_dump -U dssp dssp | gzip > backups/dssp-handmatig-$(date +%Y%m%d-%H%M%S).sql.gz
  ```
- **Wat er niet in zit:** `.env` (wachtwoorden, SMTP) en het Caddy-volume met certificaten. Bewaar `.env` apart en veilig; certificaten worden vanzelf opnieuw aangevraagd.
- **Logo's** staan in de database en zitten dus wel in de dump.

### 7. Herstel

Herstel vervangt de hele database door de inhoud van de back-up. Alles wat na het moment van de back-up is gewijzigd, gaat verloren.

```bash
docker compose stop app worker
docker compose exec -T db psql -U dssp -d postgres -v ON_ERROR_STOP=1   -c 'DROP DATABASE dssp WITH (FORCE)' -c 'CREATE DATABASE dssp OWNER dssp'
gunzip -c backups/dssp-JJJJMMDD-UUMMSS.sql.gz | docker compose exec -T db psql -U dssp -d dssp -v ON_ERROR_STOP=1 -q > /dev/null
docker compose start app worker
```

Controleer daarna `docker compose ps`, de startpagina en `/catalogue.json`. Gebruikers moeten opnieuw inloggen als hun sessie na de back-up is aangemaakt.

**Naar een nieuwe server:** installeer zoals hierboven, zet de oude `.env` terug, start alleen de database (`docker compose up -d db`), voer de drie herstelregels uit (zonder `stop`/`start`) en start daarna alles met `docker compose up -d`. Pas als laatste het DNS-record aan.

**Proef op de som:** herstel minstens één keer per jaar een back-up op een testserver, zodat je weet dat de procedure en de bestanden werken.

## Inhoud aanpassen

- **Contentpagina's**: Markdown in `content/pages/nl/`. Passages met **NALOPEN** zijn nog te controleren.
- **Interfaceteksten**: `src/i18n/nl.ts`. Een Engelse interface kan later naast `nl.ts` worden toegevoegd.
- **Huisstijl**: CSS-variabelen bovenaan `src/styles/global.css` (gecontroleerd op coe-dsc.nl, 3-12-2026).

## Licentie van de open data

De gegevens in de open endpoints zijn herbruikbaar onder [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), met naamsvermelding "Data Sharing Solution Providers, gefaciliteerd door CoE-DSC". Het CoE-DSC-logo valt hier niet onder.
