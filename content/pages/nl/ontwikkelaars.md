---
title: Voor ontwikkelaars
description: Het aanbodformaat, het JSON Schema, een voorbeeldbestand, de validator en de open endpoints.
---

Alle gegevens in de catalogus zijn ook machineleesbaar beschikbaar. Aanbieders gebruiken hetzelfde formaat om hun aanbod aan te leveren.

## Het aanbodformaat

- [Specificatie (leesbaar)](/ontwikkelaars/specificatie)
- [JSON Schema, versie 1](/schema/offering/v1.json) (draft 2020-12)
- [Voorbeeldbestand](/examples/offering.json)
- [Validator](/ontwikkelaars/validator): plak je bestand en controleer het voordat je het registreert.

## Open endpoints

Deze endpoints zijn openbaar, zonder authenticatie, met CORS open (`Access-Control-Allow-Origin: *`) en een `ETag` voor conditionele verzoeken.

| Endpoint | Inhoud |
|---|---|
| [`/catalogue.json`](/catalogue.json) | Alle actieve deelnemers met hun aanbod, op alfabet. Per deelnemer: registratiedatum, bron, laatste wijziging en het aanbod in formaat v1. |
| [`/services.json`](/services.json) | Het services model zoals de portal het gebruikt, inclusief vervallen diensten (`status: "withdrawn"`), keuzelijsten, standaardenlijst en bekende identificatieschema's. |
| [`/schema/offering/v1.json`](/schema/offering/v1.json) | Het JSON Schema van het aanbodformaat. |
| `/providers/<slug>/offering.json` | Het bestand dat de portal namens een aanbieder publiceert (route B). |

## Licentie

De open gegevens zijn herbruikbaar onder [Creative Commons Naamsvermelding 4.0 (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Vermeld bij hergebruik: "Data Sharing Solution Providers, gefaciliteerd door CoE-DSC". De licentie staat ook in elk JSON-antwoord (`license`) en in de HTTP-header `Link: <…>; rel="license"`.

Houd er bij hergebruik rekening mee dat de catalogus geen aanbeveling is en dat de gegevens door de aanbieders zelf zijn aangeleverd.
