import type { MailMessage } from '../mail';

export function loginLinkMail(to: string, link: string): MailMessage {
  return {
    to,
    subject: 'Je inloglink voor Data Sharing Solution Providers',
    text: `Hallo,

Met deze link log je in op het aanbiedersdeel van de catalogus Data Sharing Solution Providers:

${link}

De link is 15 minuten geldig en werkt één keer. Na het openen klik je op "Inloggen".

Heb je deze link niet aangevraagd? Dan kun je dit bericht negeren; er gebeurt niets.`,
  };
}

export function invitationMail(to: string, o: { providerName: string | null; invitedBy: string; loginUrl: string }): MailMessage {
  const forWhom = o.providerName ? `om het aanbod van ${o.providerName} te beheren` : 'als beheerder';
  return {
    to,
    subject: 'Uitnodiging voor het aanbiedersdeel van Data Sharing Solution Providers',
    text: `Hallo,

${o.invitedBy} heeft je toegang gegeven tot de catalogus Data Sharing Solution Providers, ${forWhom}.

Inloggen gaat zonder wachtwoord. Ga naar

${o.loginUrl}

en vul dit e-mailadres in (${to}). Je ontvangt dan een inloglink.`,
  };
}
