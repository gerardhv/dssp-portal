import type { MailMessage } from '../mail';

const list = (errors: { message: string; path?: string }[]) =>
  errors.slice(0, 20).map((e) => `- ${e.path && e.path !== '/' ? `${e.path}: ` : ''}${e.message}`).join('\n') + (errors.length > 20 ? `\n- … en nog ${errors.length - 20}` : '');

export function sourceErrorMail(to: string, o: { providerName: string; url: string; result: string; errors: { message: string; path?: string }[]; portalUrl: string }): MailMessage {
  const what = o.result === 'unreachable' ? 'kon niet worden opgehaald' : 'is opgehaald, maar voldoet niet aan het formaat';
  return {
    to,
    subject: `Het aanbodbestand van ${o.providerName} ${what}`,
    text: `Hallo,

Het aanbodbestand van ${o.providerName} op

${o.url}

${what}. De catalogus toont daarom nog de laatste geldige versie.

${list(o.errors)}

Na een herstel wordt het bestand bij de volgende dagelijkse ronde opgehaald, of direct via "Nu verversen" op ${o.portalUrl}.
Je ontvangt over deze fout geen nieuwe e-mail zolang hij hetzelfde blijft. Lukt het 30 dagen niet, dan krijgt het profiel de markering "Niet recent bevestigd".`,
  };
}

export function domainPendingMail(to: string, o: { providerName: string; url: string; registeredDomain: string; adminUrl: string }): MailMessage {
  return {
    to,
    subject: `Goedkeuring nodig: bron-URL van ${o.providerName} op een ander domein`,
    text: `Hallo,

${o.providerName} heeft als bron voor het aanbod een URL opgegeven op een ander domein dan bij de registratie is vastgelegd (${o.registeredDomain}):

${o.url}

Het bestand wordt pas opgehaald als een beheerder dit goedkeurt: ${o.adminUrl}`,
  };
}

export function domainDecisionMail(to: string, o: { providerName: string; url: string; approved: boolean; portalUrl: string }): MailMessage {
  return {
    to,
    subject: o.approved ? `Bron-URL van ${o.providerName} goedgekeurd` : `Bron-URL van ${o.providerName} niet goedgekeurd`,
    text: o.approved
      ? `Hallo,

De beheerder heeft de bron-URL ${o.url} goedgekeurd. Het bestand is direct opgehaald; de uitkomst zie je op ${o.portalUrl}.`
      : `Hallo,

De beheerder heeft de bron-URL ${o.url} niet goedgekeurd, omdat het domein afwijkt van het domein dat voor ${o.providerName} is geregistreerd. Geef een URL op je eigen domein op via ${o.portalUrl}, of neem contact op met info@coe-dsc.nl.`,
  };
}

export function sourceFailingAdminMail(to: string, o: { providers: { name: string; url: string; since: Date }[]; adminUrl: string }): MailMessage {
  return {
    to,
    subject: `${o.providers.length} bron(nen) al 30 dagen niet bijgewerkt`,
    text: `Hallo,

Van deze deelnemers kon het aanbodbestand al 30 dagen of langer niet worden verwerkt. Hun profiel heeft nu de markering "Niet recent bevestigd".

${o.providers.map((p) => `- ${p.name}: ${p.url} (sinds ${p.since.toISOString().slice(0, 10)})`).join('\n')}

Overzicht: ${o.adminUrl}`,
  };
}
