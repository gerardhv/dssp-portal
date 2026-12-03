# Plan: dienstencatalogus Data Sharing Solution Providers

Status: **voorstel, wacht op akkoord**. Datum: 3 december 2026.
Bijlagen in deze map: [`offering-v1.schema.json`](offering-v1.schema.json) (het schema) en [`offering-example.json`](offering-example.json) (ingevuld voorbeeld). Beide zijn getest met Ajv (draft 2020-12, strict mode): het voorbeeld is geldig en de ongeldige varianten worden afgewezen.

---

## 1. Architectuur en stackkeuze

### Voorstel

Eén Node.js-applicatie in één container, met één PostgreSQL-database.

| Onderdeel | Keuze | Waarom |
|---|---|---|
| Taal | TypeScript (strict) | Gevraagd; één taal voor server, validatie en tests |
| Webframework | **Astro 5** in servermodus (`@astrojs/node`, standalone) | Rendert standaard HTML zonder client-JavaScript; Markdown-pagina's zijn ingebouwd (content collections); formulieren werken als gewone POST, dus zonder JS; API-endpoints voor de JSON-bestanden in dezelfde app |
| Database | **PostgreSQL 16** | Relationeel, bij elke Europese aanbieder als beheerde dienst te krijgen (back-ups geregeld) |
| Database-toegang | Drizzle ORM + migraties in de repo | Getypeerd, dunne laag, geen eigen querytaal |
| Schemavalidatie | **Ajv** (draft 2020-12) + `ajv-formats` | Eén module `validateOffering()` voor route A, route B en de validator |
| Ophalen van URL's | `undici` met eigen DNS-lookup en IP-controle | Zie §6, het grootste risico |
| Logo's | `sharp` | Omzetten naar één vast formaat (WebP, max. 320×160) en opslaan in de database; SVG wordt gerasterd, dus er komt geen actieve SVG op de site |
| E-mail | SMTP via `nodemailer` | Werkt met elke Europese mailaanbieder; lokaal Mailpit |
| Planner | `croner` in het proces, met PostgreSQL advisory lock | Dagelijks ophalen en herinneringen zonder aparte worker; de lock voorkomt dubbel draaien bij meer dan één instantie |
| Tests | Vitest (unit en integratie, database via PGlite), Playwright + axe-core (e2e en toegankelijkheid, ook met JS uit) | Snel lokaal, ook op Windows zonder Docker |
| Lettertype | **Rubik** (SIL Open Font License), zelf gehost als WOFF2, gewichten 400/500/600 | Het huislettertype van coe-dsc.nl (gecontroleerd op 3-12-2026); de licentie staat zelf hosten toe |

Bewust **niet** gekozen:
- Next.js: zwaarder, client-JS standaard aanwezig, meer bewegende delen.
- Een kale Fastify-app met templates: minder afhankelijkheden, maar sessies, CSRF-controle, Markdown-pagina's en formulierafhandeling bouw je dan zelf.
- SQLite: zou in een Compose-opzet ook werken, maar PostgreSQL in Compose kost nauwelijks extra beheer en geeft betere back-up-tools (`pg_dump`) en zoekmogelijkheden.

### Hosting: Docker Compose, zelf gehost (besloten)

De portal wordt uitgerold met **Docker Compose op een server naar keuze**. Welke server dat wordt, is nog open; de opzet stelt alleen de eisen hieronder. Configuratie gaat via een `.env`-bestand (`PUBLIC_BASE_URL=https://dssp.coe-dsc.nl`, `DATABASE_URL`, `SMTP_URL`, `MAIL_FROM`, `ADMIN_EMAIL`, `SESSION_SECRET`).

`compose.yaml` voor productie:

| Dienst | Rol |
|---|---|
| `app` | De portal (Node, niet als root, read-only bestandssysteem) |
| `db` | PostgreSQL 16, data op een benoemd volume, niet bereikbaar van buitenaf |
| `proxy` | Caddy: TLS-certificaat voor `dssp.coe-dsc.nl` via Let's Encrypt, HTTP→HTTPS, beveiligingsheaders |
| `backup` | Dagelijkse `pg_dump` naar een volume, met 30 dagen bewaartermijn. Kopiëren naar een externe locatie regel je zelf |

Daarnaast `compose.dev.yaml` voor lokaal werken, met Mailpit om e-mail te bekijken.

Eisen aan de server: Linux met Docker Engine en Compose v2, 1–2 vCPU, 2 GB RAM, ±20 GB schijf, poorten 80 en 443 open, en uitgaand HTTPS (voor route A) en SMTP. De README beschrijft installeren, bijwerken (`docker compose pull && docker compose up -d`, migraties draaien automatisch bij het starten), en back-up en herstel.

### Gelaagdheid in de code

```
src/
  domain/          zuivere logica, geen I/O
    offering/      validateOffering(): schema + semantische regels (één bron)
    model/         services model, import en diff van versies
    neutrality/    sortering (alfabet), prijsdetectie, gedeelde disclaimer
  server/
    db/            Drizzle-schema, migraties, repositories
    fetch/         safeFetch(): SSRF-bescherming
    jobs/          dagelijkse ophaalronde, herinneringen, 30-dagensignaal
    auth/          magic links, sessies, rollen
    mail/          sjablonen (NL), verzending
  pages/           Astro-routes (openbaar, /portaal, JSON-endpoints)
  components/      tabellen, matrix, profielkaart, disclaimerblok
  i18n/nl.ts       alle interfaceteksten op één plek (later en.ts)
content/pages/nl/  contentpagina's als Markdown
data/              data-space-services.json (referentie, seed)
seed/              Aanbieder A/B/C
```

Eén regel geldt voor de hele codebase: **openbare uitvoer haalt aanbieders alleen op via `publicProviders()`** (actief, niet verborgen). Catalogus, matrix, zoeken, tellingen en alle JSON-endpoints gebruiken die ene functie. Zo kan een beëindigde of verborgen aanbieder nergens blijven hangen, en dat is in één test aan te tonen.

---

## 2. Datamodel

### Capability-laag (referentiedata, alleen-lezen in de portal)

- **`service_model_import`**: id, bestandsinhoud (jsonb), `exported`-datum uit het bestand, ingelezen door, ingelezen op, samenvatting van de wijzigingen.
- **`category`**: key, naam, beschrijving.
- **`service`**: `code` (PK, stabiele sleutel), naam, category_key, nature, dssc_service_type (nullable), definitie, `status` (`active` | `withdrawn`), withdrawn_at.
  Diensten worden **nooit verwijderd**. Ontbreekt een code in een nieuwe import, dan wordt hij `withdrawn`. Een naamswijziging wordt overgenomen en vastgelegd in `service_history` (code, veld, oud, nieuw, import_id).
- **`standard`**: naam (uniek), type, status.

Een import werkt in twee stappen. Eerst een droge run die laat zien wat er verandert (nieuw, hernoemd, gewijzigde definitie, vervallen) en hoeveel claims het raakt. Pas daarna bevestig je.

### Aanbod-laag

- **`provider`**: id, slug, naam, `registration_icd` + `registration_identifier` (samen uniek; zie §3), website, beschrijving, logo (bytea, al genormaliseerd), rollen, contact, mou_version, registered_at, `status` (`active` | `terminated`), terminated_at, `route` (`file` | `portal`), `hidden_reason` (null = zichtbaar), last_confirmed_at, last_changed_at.
- **`offering_version`**: elke gepubliceerde versie van het aanbod als volledig document (jsonb, exact het v1-formaat), plus bron (`file` | `portal`), content-hash, waarschuwingen, publicatiemoment en wie publiceerde. Hiermee heb je historie en een terugvaloptie ("laatst geldige versie").
- **`capability`**: de genormaliseerde regels van de **actuele** gepubliceerde versie. Deze tabel bedient zoeken, filteren, de matrix en de vergelijkingstabellen. Hij wordt bij elke publicatie opnieuw opgebouwd uit `offering_version`.
  Velden: provider_id, service_code (FK naar `service`, ook als de dienst vervallen is), delivery_model[], environment_suitability[], standards[] (alleen herkende), unrecognised_standards[], maturity, service_level_indication, description, product_name, product_url.
  Uniek: `(provider_id, service_code, coalesce(product_name, ''))`.
- **`capability_draft`**: dezelfde velden, voor route B. Het formulier bewerkt het concept; "Publiceren" bouwt er een v1-document van, valideert het met dezelfde `validateOffering()` en schrijft het naar `offering_version` en `capability`.
- **`profile_draft`**: conceptversie van de profielvelden (route B).

`serviceName` uit een bestand wordt nooit getoond. De portal toont altijd naam en definitie uit het model. Zo kan een claim de definitie nooit veranderen.

### Bronnen (route A)

- **`source`**: provider_id, url, `domain_status` (`match` | `pending_approval` | `approved` | `rejected`), etag, last_modified, last_attempt_at, last_success_at, last_result (`ok` | `unchanged` | `invalid` | `unreachable`), last_errors (jsonb), failing_since.
- **`fetch_log`**: per poging tijdstip, aanleiding (`daily` | `manual` | `register`), HTTP-status, duur, grootte, uitkomst en fouten.

### Gebruikers, toegang en logboek

- **`app_user`**: id, e-mail (uniek), `role` (`provider` | `admin`), provider_id (verplicht bij rol `provider`, leeg bij `admin`), invited_by, created_at, disabled_at.
- **`login_token`**: hash van het token, user_id, expires_at (15 min), used_at.
- **`session`**: hash van het sessie-id, user_id, expires_at (8 uur, verlengd bij gebruik).
- **`audit_log`**: tijdstip, actor, actie, doel, details (jsonb). Hierin staan alle beheeracties en ook publicaties, uitnodigingen en domeingoedkeuringen.

Ik registreer geen bezoekersgegevens per aanbieder (zie §5, eis 6).

---

## 3. Het formaat (v1)

Het volledige schema staat in [`offering-v1.schema.json`](offering-v1.schema.json). De keuzes:

- **JSON Schema draft 2020-12**, `schemaVersion` volgens het patroon `1.x`. Een v1-lezer accepteert elke 1.x-versie, zodat een minor-uitbreiding niets breekt.
- **Onbekende velden zijn toegestaan en worden genegeerd** (`additionalProperties` niet dichtgezet). De validator meldt ze wel als *informatie*, zodat een aanbieder tikfouten in veldnamen ziet (`maturiy`).
- **`@context` is gereserveerd**. Veldnamen zijn camelCase zonder dubbele punten en zonder `@`, zodat er later een JSON-LD-context naast kan zonder het formaat te breken.
- Keuzelijsten (`deliveryModel`, `environmentSuitability`, `maturity`, `roles`) staan als `enum` in het schema, met exact de Engelse waarden. `roles`: `Technology provider`, `Operator`.
- **Servicecodes en standaarden staan níet als enum in het schema**: die lijsten veranderen via de beheerimport, en het schema blijft dan stabiel. Die controles gebeuren in de semantische laag.
- URL's: alleen `https://`. Tekstvelden: platte tekst zonder stuurtekens. Bij weergave wordt altijd ge-escaped; HTML in een tekstveld komt dus letterlijk als tekst op het scherm.
- `contact`: een zakelijk e-mailadres of een https-contactpagina.
- **`registrationId`** vervangt `kvkNumber`, zodat ook buitenlandse deelnemers mee kunnen. De vorm is `{ICD}:{identifier}` volgens ISO/IEC 6523, waarbij ICD de viercijferige code van het identificatieschema is. Voorbeelden: `0106:12345678` (KvK, Nederland) en `0208:0123456789` (KBO, België). Dit is dezelfde notatie als in Peppol. De portal houdt een lijst bij van bekende ICD-codes met leesbare namen, waaruit de beheerder kiest bij het registreren. In het openbare profiel staat bijvoorbeeld "KvK 12345678". *NALOPEN: welke landen en registers verwacht je? Ik begin met 0106 (KvK) en 0208 (KBO), en zoek de rest bij M1 op in de officiële ICD-lijst. Niet elk handelsregister heeft een eigen ICD-code; Duitse bedrijven bijvoorbeeld niet. Daar hebben we een keuze nodig, bijvoorbeeld de EUID (de Europese registeridentificatie uit BRIS). Dat leg ik je voor zodra zo'n deelnemer zich meldt.*
- `capabilities` mag leeg zijn: een deelnemer zonder aanbod blijft deelnemer.

### Semantische regels (bovenop het schema; zelfde code voor A, B en validator)

| Regel | Ernst |
|---|---|
| `serviceCode` bestaat niet in het model (en heeft nooit bestaan) | **Fout** |
| `serviceCode` verwijst naar een vervallen dienst | Waarschuwing: "verwijst naar vervallen dienst" |
| `serviceName` wijkt af van de naam in het model | Waarschuwing |
| Standaard niet in de lijst | Waarschuwing "niet herkend"; wordt opgeslagen maar niet gepubliceerd, en verschijnt bij de beheerder als kandidaat. Zodra de beheerder hem toevoegt, wordt hij zonder nieuwe upload zichtbaar |
| Dubbele combinatie servicecode + productnaam | **Fout** |
| `registrationId` ≠ identifier van de geregistreerde deelnemer (route A) | **Fout** |
| `registrationId` met ICD `0106` (KvK) is geen 8 cijfers | **Fout** |
| ICD-code staat niet in de lijst van bekende identificatieschema's van de portal | Waarschuwing |
| Vrije tekst lijkt een prijs te bevatten (€, EUR, "per maand", "korting", "tarief", …) | Waarschuwing, met de vermelding dat prijzen niet zijn toegestaan |
| Onbekend veld | Informatie |

Er is één fout of meer: dan wordt het hele bestand afgewezen en blijft de laatst geldige versie staan. Met alleen waarschuwingen wordt het bestand gepubliceerd.

### Open endpoints

Alle drie openbaar, zonder authenticatie, met `Access-Control-Allow-Origin: *`, een `ETag`, `Cache-Control: public, max-age=300`, een veld `license` in de JSON en een HTTP-header `Link: <…>; rel="license"`.

- `/schema/offering/v1.json`: het schema hierboven.
- `/services.json`: categorieën, diensten (inclusief `status`, zodat vervallen codes herkenbaar blijven), keuzelijsten, standaardenlijst, de versie van het model en de licentie.
- `/catalogue.json`: per actieve, niet-verborgen aanbieder, op alfabet: `slug`, `registeredAt`, `mouVersion`, `source` (`self-published` | `portal`), `sourceUrl`, `lastChanged`, `notRecentlyConfirmed`, en `offering` (het v1-document zoals gepubliceerd). Alleen herkende standaarden, geen claims op vervallen diensten.
- `/providers/<slug>/offering.json`: voor route B het gepubliceerde bestand. Bij een beëindigde of verborgen aanbieder: `410 Gone`.
- `/examples/offering.json`: het voorbeeldbestand.

---

## 4. Paginastructuur

Interface in het Nederlands. Alle teksten staan in `src/i18n/nl.ts` en de routes worden via één helper gemaakt, zodat er later een `/en/`-variant bij kan.

**Openbaar (geen cookies, geen JS nodig)**

| Route | Inhoud |
|---|---|
| `/` | Korte uitleg en drie ingangen: zoek op dienst, bekijk aanbieders, hulp nodig bij je behoefte |
| `/diensten` | Services model per categorie: code, naam, definitie, aantal aanbieders (ook bij 0, zonder oordeel) |
| `/diensten/{code}` | Definitie, categorie, nature, DSSC-type, met daaronder de vergelijkingstabel. Filters en sortering als GET-formulier, dus zonder JS. Standaard op alfabet van aanbieder |
| `/aanbieders` | Alle aanbieders op alfabet, allemaal in dezelfde opmaak |
| `/aanbieders/{slug}` | Profiel en capabilities per categorie, link naar website en contactpunt, laatste wijziging, bron, "gegevens aangeleverd door de aanbieder" en eventueel "niet recent bevestigd" |
| `/matrix` | Breed scherm: tabel met diensten als rijen en aanbieders als kolommen (op alfabet), vaste eerste kolom en kopregel. Smal scherm: per categorie uitklapbare lijsten (`<details>`, zonder JS) met per dienst de aanbieders. Een markering is nooit alleen kleur: er staat ook tekst voor schermlezers bij |
| `/zoeken?q=` | Over dienstnamen, definities, aanbieders, producten en standaarden |
| `/over`, `/services-model`, `/voor-initiatieven`, `/voor-aanbieders`, `/ontwikkelaars`, `/mou`, `/privacy` | Contentpagina's (Markdown) |
| `/ontwikkelaars/specificatie` | Leesbare specificatie van het formaat, gegenereerd uit het schema plus toelichting |
| `/ontwikkelaars/validator` | JSON plakken en valideren (server-side POST, werkt zonder JS) |

Elke pagina met aanbod toont hetzelfde **disclaimerblok** (eén component): de catalogus is geen aanbeveling, de gegevens komen van de aanbieders zelf, en afnemers zijn vrij om ook aanbieders te kiezen die geen deelnemer zijn.

**Aanbieders (`/portaal`, login)**

Inloggen, dashboard (status, waarschuwingen, fouten van de bron, vervallen diensten), profiel, route kiezen, aanbod (lijst, toevoegen, wijzigen, verwijderen), voorbeeldweergave, publiceren, bron (route A: URL registreren, nu verversen, ophaalhistorie), downloaden van het eigen bestand, eenmalig importeren van een extern bestand, collega's uitnodigen, en de validator met URL-test.

Bij "dienst toevoegen" kies je de dienst uit een lijst per categorie waarin de **definitie zichtbaar is**: gewone radioknoppen met de definitie eronder, dus geen dropdown met alleen namen.

**Beheer (`/portaal/beheer`, rol admin)**

Deelnemers (registreren, eerste gebruiker uitnodigen, beëindigen, tijdelijk verbergen met reden, domeinafwijkingen goedkeuren), bronnen (status van de laatste ophaalactie, bronnen die al 30 dagen of langer niet lukken), referentiedata (services model inlezen met droge run, standaardenlijst beheren, kandidaat-standaarden), en het logboek. Er is bewust **geen** knop om inhoud van een aanbieder te bewerken.

---

## 5. Neutraliteit: hoe ik de eisen uit §6 aantoonbaar maak

| Eis | Invulling | Bewijs |
|---|---|---|
| 1. Geen rangorde | Eén sorteerfunctie (`Intl.Collator('nl')`) voor alle aanbiederslijsten; sorteren alleen op objectieve velden; geen velden voor score of uitgelicht in het datamodel | Test: alle lijsten en `catalogue.json` staan standaard op alfabet; e2e-test op de volgorde |
| 2. Gelijke ruimte | Eén profielkaartcomponent; logo's genormaliseerd en in een vaste box (160×80, `object-fit: contain`); tekstlengtes begrensd | Visuele snapshottest met drie aanbieders |
| 3. Geen prijzen | Geen prijsvelden; hint bij elk vrij tekstveld; prijsdetectie als waarschuwing; beheerder kan verbergen | Unittests voor de detector |
| 4. Geen leadformulier | Contact alleen via link naar de aanbieder. De portal heeft geen formulier dat naar een aanbieder gaat | Review en e2e: openbare pagina's hebben geen POST-formulieren behalve zoeken en validator |
| 5. Geen inzage bij elkaar | Alle queries in het aanbiedersdeel gaan via `scopedTo(session.providerId)`; ids in URL's worden altijd tegen de eigen provider gecontroleerd | Integratietests: aanbieder A probeert data van B te lezen, te wijzigen en te verwijderen |
| 6. Geen tracking | Geen cookies in het openbare deel (sessiecookie alleen met `Path=/portaal`), geen externe scripts of fonts, logo's vanaf eigen domein, strikte CSP. **Voorstel: in v1 geen bezoekstatistiek** | e2e: openbare responses bevatten geen `Set-Cookie`; CSP-header aanwezig |
| 7. Disclaimer | Eén component, verplicht in de layout van aanbodpagina's | e2e: elke aanbodpagina bevat het blok |

---

## 6. Beveiliging van het ophalen (route A, logo's, URL-test)

Alle uitgaande verzoeken lopen via één functie, `safeFetch()`:

1. Alleen `https:`, alleen poort 443, geen gebruikersnaam of wachtwoord in de URL.
2. **De DNS-resolutie doe ik zelf**, en elk adres dat terugkomt (A en AAAA) toets ik. Geblokkeerd: privé, loopback, link-local, CGNAT (100.64/10), 0/8, benchmark (198.18/15), multicast, gereserveerd, IPv6 ULA (fc00::/7), link-local (fe80::/10), IPv4-mapped (::ffff:0:0/96), NAT64 (64:ff9b::/96) en 6to4/Teredo met een ingebed privé-adres. Alleen `unicast`-adressen in de publieke ruimte komen erdoor.
3. De verbinding gaat **naar het getoetste IP-adres** (een lookup-hook in undici), met SNI en Host op de hostnaam. Zo is DNS-rebinding tussen toetsen en verbinden niet mogelijk.
4. Redirects volg ik handmatig, maximaal 3, en bij elke stap gelden dezelfde controles.
5. Totale time-out 10 seconden. Maximaal 1 MB: eerst `Content-Length` controleren, daarna tellen tijdens het streamen en afbreken bij overschrijding.
6. `Content-Type` moet `application/json` zijn (met charset), bij logo's alleen afbeeldingstypes.
7. Geen cookies, geen proxy uit omgevingsvariabelen, een vaste User-Agent met een link naar de ontwikkelaarspagina.
8. Het domein moet overeenkomen met de website van de aanbieder (registreerbaar domein via de Public Suffix List; subdomeinen zijn toegestaan). Wijkt het af, dan krijgt de URL de status `pending_approval` bij de beheerder.
9. Inhoud: JSON.parse met dieptelimiet, daarna `validateOffering()` en de controle van `registrationId`.

**Statusverloop.** Een geldig bestand wordt gepubliceerd. Een ongeldig of onbereikbaar bestand laat de oude versie staan, de fout staat in het dashboard en de aanbieder krijgt **één e-mail per nieuwe fout** (niet elke dag opnieuw). Lukt het 30 dagen niet, dan verschijnt openbaar "niet recent bevestigd" en krijgt de beheerder een signaal in het dashboard en per e-mail. "Nu verversen" kan maximaal één keer per minuut per aanbieder.

**URL-test in de validator.** Alleen voor ingelogde aanbieders, met een limiet per uur. Plakken van JSON kan openbaar, want daar wordt niets opgehaald. Zo wordt de portal geen open ophaaldienst voor anonieme bezoekers.

**Inloggen.** Een magic link met een eenmalig token (alleen de hash wordt opgeslagen, 15 minuten geldig). De link opent een bevestigingspagina met een knop "Inloggen" (POST). Virusscanners van mailservers die links vooraf openen, verbruiken het token dan niet. Verder: Astro-origin-check op alle POST-verzoeken, cookies `HttpOnly; Secure; SameSite=Lax; Path=/portaal`, en een rate limit op het aanvragen van links. Het antwoord is altijd hetzelfde, of het adres nu bekend is of niet.

---

## 7. Mijlpalen

Elke mijlpaal is los te demonstreren met `docker compose up` en de seed-data.

**M1. Openbare catalogus**
- Projectopzet, Dockerfile, compose (app, Postgres, Mailpit), CI-script (lint, typecheck, tests).
- Import van `data-space-services.json`, inclusief de logica voor hernoemen en vervallen (nog zonder beheerscherm).
- `validateOffering()` met het schema en de semantische regels.
- Seed: Aanbieder A (route A, eigen bestand), B (route B) en C (route B), met fictieve domeinen op `.example` (RFC 2606, gegarandeerd niet bestaand).
- Alle openbare pagina's, de matrix met mobiele weergave, zoeken, het disclaimerblok, het ontwerpsysteem (CSS-variabelen, kleuraccenten per categorie, Rubik, CoE-DSC-logo in de voettekst).
- Open endpoints, schema, voorbeeldbestand, leesbare specificatie, en de plak-validator.
- Tests: schemavalidatie (geldig en ongeldig), verdwijnen van een beëindigde aanbieder uit alle uitvoer, alfabetische volgorde, geen cookies.

**M2. Aanbiedersdeel en route B**
- Magic-link-login, sessies, uitnodigen van collega's. Tot M4 nodig je de eerste gebruiker uit via een CLI-commando (`npm run admin:invite`).
- Profiel en aanbod bewerken, dienstkiezer met definitie, voorbeeldweergave, publiceren met bevestiging.
- Publicatie van `/providers/<slug>/offering.json`, het eigen bestand downloaden, een extern bestand eenmalig importeren.
- Validator met URL-test, halfjaarlijkse herinnering.
- Tests: autorisatie tussen aanbieders, publicatieflow.

**M3. Route A**
- URL registreren, domeincontrole, `safeFetch()`, dagelijkse ophaalronde, "Nu verversen", ophaalhistorie, e-mail bij fouten, de 30-dagenmarkering.
- Een minimaal beheerscherm om domeinafwijkingen goed te keuren (hoort functioneel bij deze route).
- Tests: de complete SSRF-set (privé-adressen v4/v6, mapped, redirect naar privé, rebinding via lookup, grootte, time-out, content-type, poort, schema), een afwijkende `registrationId`, en dat een ongeldig bestand de oude versie laat staan.

**M4. Beheer, content, toegankelijkheid, uitrol**
- Volledig beheerdeel: deelnemers, beëindigen, verbergen, bronnen, referentiedata met droge run, kandidaat-standaarden, logboek.
- Contentpagina's in Markdown, met wat jij moet nalopen gemarkeerd als `> **NALOPEN:** …`.
- Toegankelijkheid: axe-core op alle paginatypes, toetsenbordtest, contrastcontrole, test met 200% zoom en 320 px breed.
- README voor lokaal starten en uitrollen met Docker Compose op een eigen server, inclusief DNS, e-mailinstellingen (SPF/DKIM), back-up en herstel.

Na elke mijlpaal krijg je een kort verslag: wat werkt, wat ik getest heb en hoe, wat nog openstaat, en waar ik afwijk van de opdracht.

---

## 8. Aannames (pas ik toe tenzij je anders zegt)

1. **Claims op vervallen diensten** blijven zichtbaar voor de aanbieder en de beheerder, met de markering "verwijst naar vervallen dienst". **Openbaar tonen we ze niet**, omdat de dienst niet meer in het model staat. Ze verdwijnen niet uit de database.
2. **Route A heeft geen aparte publiceerknop per wijziging.** De aanbieder bevestigt bij het registreren van de URL eenmalig dat hij instaat voor de juistheid. Elke geldige nieuwe versie van zijn bestand wordt daarna automatisch gepubliceerd.
3. **Halfjaarlijkse herinnering bij route B.** Blijft bevestiging 30 dagen na de herinnering uit, dan krijgt het profiel dezelfde markering "niet recent bevestigd" als bij route A. Zo worden beide routes gelijk behandeld.
4. Een gebruiker hoort bij precies één aanbieder. Iemand die voor twee aanbieders werkt, gebruikt twee e-mailadressen.
5. Een verborgen profiel verdwijnt uit alle openbare uitvoer, net als een beëindigd profiel, maar het blijft in te zien voor de aanbieder zelf, met de reden erbij.
6. Geen bezoekstatistiek in v1. Een cookieloze, geaggregeerde teller per paginatype kan later voor de beheerder.
7. `/providers/<slug>/offering.json` bestaat alleen voor route B. Gegevens van route A staan in `catalogue.json`, met de bron-URL erbij.

## 9. Huisstijl (gecontroleerd op coe-dsc.nl, 3 december 2026)

De waarden hieronder komen uit de stylesheet van coe-dsc.nl (de globale kleuren van het thema) en uit de logobestanden. Ze wijken licht af van de schattingen in de opdracht.

| Rol | Opdracht | coe-dsc.nl | Contrast op wit | Gebruik in de portal |
|---|---|---|---|---|
| Marine (primair) | `#05004D` | **`#020059`** (logo: `#06004F`) | 18,3:1 | Koppen, voettekst-achtergrond, kopbalk |
| Blauw (accent) | `#3B4FD8` | **`#3D52D5`** | 6,2:1 ✔ | Links, focusring, knoppen |
| Groen (secundair) | `#3FA960` | **`#41A765`** (logo: `#399E5A`) | 3,0:1 ✘ voor tekst | Alleen lijnen, vlakken en markeringen. Groene tekst wordt `#2B7A46` (5,3:1) |
| Tekst | – | **`#4A495B`** | 8,8:1 ✔ | Lopende tekst |
| Lichte vlakken | – | `#B7B6C3` op 13% (≈ `#F6F6F8`) | – | Achtergrond van secties en tabelkoppen |

Op de marine voettekst: blauw haalt maar 2,9:1. Links in de voettekst worden daarom wit, met onderstreping. Groen haalt daar 6,1:1 en mag als accent.

**Lettertype:** Rubik, net als op coe-dsc.nl. Zelf gehost.

**Logo:** coe-dsc.nl heeft twee SVG-versies. De gewone versie (126×53, marine, blauw en groen, ±11,6 kB) is voor een lichte achtergrond. De witte versie (115×48, ±11,5 kB) is voor een donkere achtergrond, dus voor de marine voettekst. Ik heb ze bekeken: er zit geen script in. Ik neem de witte versie op in `public/brand/` voor de voettekst, met de gewone versie als reserve, met een link naar coe-dsc.nl en de alt-tekst "CoE-DSC". Het logo staat alleen in de voettekst, zoals de opdracht vraagt.

**Vormtaal:** de site gebruikt afgeronde lijnvormen als decoratie (`shape-left.svg` in de kop). In de portal komt dat spaarzaam terug als één afgeronde lijn in de kopbalk. Ik neem het bestand niet over.

**Kleuraccenten per categorie** (ingetogen; altijd samen met de categorienaam of -code, nooit kleur alleen):
- Federation services: marine `#020059`
- Participant agent services: blauw `#3D52D5`
- Value creation services: groen `#41A765`

## 10. Besluiten en open punten

Besloten (antwoorden van 3 december 2026):
1. **Licentie:** CC BY 4.0, ook voor de definities van het services model in `/services.json`.
2. **Domein:** `dssp.coe-dsc.nl`. Het schema heeft als `$id` `https://dssp.coe-dsc.nl/schema/offering/v1.json`.
3. **Organisatie-identifier:** `registrationId` in de vorm `{ICD}:{identifier}` (ISO/IEC 6523), in plaats van `kvkNumber`.
4. **Hosting:** Docker Compose, zelf gehost; de server is nog niet gekozen.
5. **E-mail:** afzender op `@coe-dsc.nl`. Voorstel: `MAIL_FROM=noreply@coe-dsc.nl` en signalen voor de beheerder naar `ADMIN_EMAIL=info@coe-dsc.nl`. Beide zijn instelbaar.
6. **Huisstijl en logo:** van coe-dsc.nl, zie §9.
7. **Aannames 1–3 in §8:** je hebt hier niet op gereageerd. Ik pas ze toe zoals ze er staan.

Open, maar het blokkeert M1 niet:
- **E-mail van `@coe-dsc.nl`** komt alleen aan als de beheerder van het domein de SMTP-dienst toevoegt aan het SPF-record en DKIM instelt. Anders komen de inloglinks in de spam. De SMTP-dienst kiezen we bij de uitrol.
- **DNS:** `dssp.coe-dsc.nl` moet als A/AAAA-record naar de gekozen server wijzen.
- **MoU-tekst:** de downloadbare PDF en het versienummer heb ik nog niet. Op coe-dsc.nl heb ik hem niet gezien. Tot hij er is, staat er een plaatshouder op `/mou`.
