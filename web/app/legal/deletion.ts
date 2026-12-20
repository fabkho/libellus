import { EMAIL_LINK } from './placeholders'
import type { LegalDocument } from './types'

/**
 * `/delete-account`: how a member deletes her account and what happens to her data (issue #90, Google Play's
 * account-deletion requirement: the app deletes in Profile, and this public page is the address outside the
 * app). Written against the app's own delete (`stores/session.ts` `deleteAccount`) and the privacy notice's
 * retention section (legal/privacy.ts); when either changes, this changes with it and with a new version
 * date (docs/legal-checklist.md).
 */
export const DELETION: LegalDocument = {
  en: {
    title: 'Delete your account',
    lead: 'You can delete your BetterReads account, and everything in it, yourself, in the app. This page says how, and what happens to your data.',
    version: 'Version: 19 December 2026',
    sections: [
      {
        id: 'in-app',
        heading: 'Delete it in the app',
        blocks: [
          { p: 'Sign in, open **Profile**, tap the gear for **Settings**, and tap **Delete account** at the end of the list. Confirm the question that follows. You are signed out at once, and the account cannot be restored.' },
          { p: 'The app needs a connection for it: while you are offline the row is disabled. If a change on the device has not reached the server yet, the app says so before you confirm, and that change is lost with the account.' },
        ],
      },
      {
        id: 'what',
        heading: 'What is deleted',
        blocks: [
          {
            ul: [
              '**Your account and everything in it**: your Library, reading sessions, ratings, reviews, Collections, name, photo, profile links, follows, follow requests, blocks, activity, buddy read memberships, messages and reactions, and your sign-in. It is removed from the database at once.',
              '**Voice recordings**: the audio of your voice messages and voice notes is removed from storage shortly after, normally within the hour.',
              '**On your phone**: the Library and everything else the app kept on the device are removed with the account.',
            ],
          },
        ],
      },
      {
        id: 'kept',
        heading: 'What is kept afterwards',
        blocks: [
          {
            ul: [
              '**Backups**: a nightly encrypted backup is deleted after 35 days, so a deleted account has left the backups within 35 days. Profile photos and voice recordings are not part of the backups.',
              '**Error reports at Sentry**: 30 days; they hold no account id, so they cannot be tied to an account.',
              '**Buddy reads**: the room stays for its other members. The messages you wrote go with your account.',
              '**A sign-up that was never confirmed**: removed after a day.',
            ],
          },
        ],
      },
      {
        id: 'email',
        heading: 'If you cannot sign in',
        blocks: [
          { p: `Write to ${EMAIL_LINK} from the email address of your account and tell me that you want it deleted. I may ask you to confirm from that address; then the account is deleted as above. I answer and carry it out within one month (Art. 12(3) GDPR), normally much sooner.` },
          { p: 'The [privacy notice](/privacy) has the full text on what is processed, who else is involved and your rights.' },
        ],
      },
    ],
  },
  de: {
    title: 'Konto löschen',
    lead: 'Du kannst dein BetterReads-Konto und alles darin selbst löschen, in der App. Hier steht, wie das geht und was mit deinen Daten passiert.',
    version: 'Stand: 19. Dezember 2026',
    sections: [
      {
        id: 'in-app',
        heading: 'In der App löschen',
        blocks: [
          { p: 'Melde dich an, öffne **Profil**, tippe auf das Zahnrad für **Einstellungen**, und tippe am Ende der Liste auf **Konto löschen**. Bestätige die Rückfrage. Du bist sofort abgemeldet, und das Konto lässt sich nicht zurückholen.' },
          { p: 'Die App braucht dafür eine Verbindung: offline ist die Zeile deaktiviert. Gibt es auf dem Gerät eine Änderung, die den Server noch nicht erreicht hat, sagt dir die App das vor der Rückfrage, und die Änderung geht mit dem Konto verloren.' },
        ],
      },
      {
        id: 'what',
        heading: 'Was gelöscht wird',
        blocks: [
          {
            ul: [
              '**Dein Konto und alles darin**: deine Bibliothek, Lesevorgänge, Bewertungen, Rezensionen, Sammlungen, dein Name, dein Foto, deine Profil-Links, Follows, Follow-Anfragen, Blocks, Aktivität, Mitgliedschaften in Buddy-Reads, Nachrichten und Reaktionen und deine Anmeldung. Alles wird sofort aus der Datenbank entfernt.',
              '**Sprachaufnahmen**: die Audiodateien deiner Sprachnachrichten und Sprachnotizen werden kurz danach aus dem Speicher entfernt, normalerweise innerhalb einer Stunde.',
              '**Auf deinem Handy**: die Bibliothek und alles, was die App auf dem Gerät gespeichert hat, werden mit dem Konto entfernt.',
            ],
          },
        ],
      },
      {
        id: 'kept',
        heading: 'Was danach bleibt',
        blocks: [
          {
            ul: [
              '**Backups**: ein nächtliches verschlüsseltes Backup wird nach 35 Tagen gelöscht; ein gelöschtes Konto hat die Backups also nach 35 Tagen verlassen. Profilfotos und Sprachaufnahmen sind nicht Teil der Backups.',
              '**Fehlerberichte bei Sentry**: 30 Tage; sie tragen keine Konto-Kennung und lassen sich keinem Konto zuordnen.',
              '**Buddy-Reads**: der Raum bleibt für die anderen Mitglieder. Die Nachrichten, die du geschrieben hast, gehen mit deinem Konto.',
              '**Eine nie bestätigte Anmeldung**: wird nach einem Tag entfernt.',
            ],
          },
        ],
      },
      {
        id: 'email',
        heading: 'Wenn du dich nicht anmelden kannst',
        blocks: [
          { p: `Schreib von der E-Mail-Adresse deines Kontos an ${EMAIL_LINK} und sag mir, dass du es löschen möchtest. Ich bitte dich vielleicht, von dieser Adresse aus zu bestätigen; dann wird das Konto wie oben gelöscht. Ich antworte und führe es innerhalb eines Monats aus (Art. 12 Abs. 3 DSGVO), normalerweise deutlich schneller.` },
          { p: 'Die [Datenschutzerklärung](/privacy) sagt alles Weitere dazu, welche Daten verarbeitet werden, wer sonst beteiligt ist und welche Rechte du hast.' },
        ],
      },
    ],
  },
}
