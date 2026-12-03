# Data Sharing Solution Providers: dienstencatalogus

Webportal waarin aanbieders van technologie voor data delen hun diensten zichtbaar maken, ingedeeld volgens het **Data Space Services Model**, gefaciliteerd door CoE-DSC.

- Openbaar deel: services model, dienstpagina's met vergelijkingstabel, aanbieders, matrix, zoeken, contentpagina's.
- Open data: `/catalogue.json`, `/services.json`, `/schema/offering/v1.json` (CC BY 4.0, CORS open).
- Aanbiedersdeel (route B), route A (zelf publiceren) en het beheerdeel volgen in mijlpalen M2–M4; zie [docs/plan/PLAN.md](docs/plan/PLAN.md).

## Stand van zaken

| Mijlpaal | Inhoud | Status |
|---|---|---|
| M1 | Openbare catalogus, schema, voorbeeldbestand, open endpoints, validator (plakken) | gereed |
| M2 | Aanbiedersdeel, route B, magic-link-login, validator met URL-test | gepland |
| M3 | Route A: registreren, ophalen, valideren, statusmeldingen | gepland |
| M4 | Beheerdeel, toegankelijkheidscontrole, uitroldocumentatie | gepland |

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

Twee ontwerpregels om te bewaken:

1. **Eén validatiefunctie**: `validateOffering()` in `src/domain/offering/validate.ts` wordt gebruikt door route A, route B en de validator. Het schema staat in `src/domain/offering/offering-v1.schema.json`.
2. **Eén openbaar leesmodel**: alle openbare uitvoer haalt aanbieders op via `loadPublicCatalogue()` in `src/server/catalogue.ts`. Daardoor verdwijnt een beëindigde of verborgen deelnemer overal tegelijk.

## Lokaal starten

Vereist: Node.js 22 of nieuwer. Docker is niet nodig; zonder `DATABASE_URL` gebruikt de app een ingebouwde PostgreSQL (PGlite) in `.data/pglite`.

```powershell
npm install
npm run db:setup     # migraties + services model + demo-aanbieders A, B en C
npm run dev          # http://localhost:4321
```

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
- `tests/smoke`: tegen een draaiende productieserver (404's, CSP, geen cookies, CSRF-controle, ETag):

```powershell
$env:SMOKE_URL = "http://localhost:4400"; npx vitest run tests/smoke
```

## Uitrollen met Docker Compose

Op een Linux-server met Docker Engine en Compose v2, met poorten 80 en 443 open en een DNS-record voor het domein naar de server.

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
| `backup` | Dagelijkse `pg_dump` naar `./backups`, bewaartermijn `BACKUP_KEEP_DAYS` (standaard 30). Kopieer deze map zelf naar een externe locatie. |

**Demo-omgeving:** zet `SEED_DEMO=true` in `.env` om de fictieve aanbieders A, B en C te laden. In productie: `false`.

**Bijwerken:**

```bash
git pull && docker compose up -d --build
```

**Herstel van een back-up:**

```bash
docker compose stop app
gunzip -c backups/dssp-JJJJMMDD-UUMMSS.sql.gz | docker compose exec -T db psql -U dssp -d dssp
docker compose start app
```

(Herstel op een lege database: `docker compose down`, volume `dssp_db-data` verwijderen, `docker compose up -d db`, dan bovenstaande `psql`-regel, dan `docker compose up -d`.)

**Nieuwe versie van het services model inlezen** (tot het beheerscherm in M4 er is):

```bash
docker compose cp nieuw-model.json app:/tmp/model.json
docker compose exec app npx tsx scripts/import-model.ts /tmp/model.json          # droge run: toont wat er verandert
docker compose exec app npx tsx scripts/import-model.ts /tmp/model.json --apply  # doorvoeren
```

Diensten die in de nieuwe versie ontbreken, worden nooit verwijderd maar krijgen de status "withdrawn". Claims die ernaar verwijzen blijven bewaard, worden niet meer openbaar getoond en geven bij valideren de waarschuwing "verwijst naar vervallen dienst".

## Inhoud aanpassen

- **Contentpagina's**: Markdown in `content/pages/nl/`. Passages met **NALOPEN** zijn nog te controleren.
- **Interfaceteksten**: `src/i18n/nl.ts`. Een Engelse interface kan later naast `nl.ts` worden toegevoegd.
- **Huisstijl**: CSS-variabelen bovenaan `src/styles/global.css` (gecontroleerd op coe-dsc.nl, 3-12-2026).

## Licentie van de open data

De gegevens in de open endpoints zijn herbruikbaar onder [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), met naamsvermelding "Data Sharing Solution Providers, gefaciliteerd door CoE-DSC". Het CoE-DSC-logo valt hier niet onder.
