import { EMAIL_LINK } from './placeholders'
import type { LegalDocument } from './types'

/**
 * `/delete-account`: how a member deletes her account and what happens to her data (issue #90, Google Play's
 * account-deletion requirement: the app deletes in Profile, and this public page is the address outside the
 * app, with the email route a first-class option). Written against the app's own delete (`stores/session.ts`
 * `deleteAccount`), the storage sweeps (`docs/OPERATIONS.md`, "Voice messages") and the privacy notice's
 * retention section (legal/privacy.ts); when any of them changes, this changes with it and with a new version
 * date (docs/legal-checklist.md).
 */
export const DELETION: LegalDocument = {
  en: {
    title: 'Delete your account',
    lead: 'You can delete your BetterReads account, and the data in it, yourself in the app or by email. This page says how, and what happens to your data.',
    version: 'Version: 23 December 2026',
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
        id: 'email',
        heading: 'Delete it by email',
        blocks: [
          { p: `You do not have to sign in or use the app to ask for deletion. Write to ${EMAIL_LINK} from the email address of your account and say that you want it deleted. I may ask you to confirm from that address; then I delete the account and the data described below, including your profile photo and the stored files of your voice messages, voice notes and photo notes. I answer and carry it out within one month (Art. 12(3) GDPR), normally much sooner.` },
          { p: 'The [privacy notice](/privacy) has the full text on what is processed, who else is involved and your rights.' },
        ],
      },
      {
        id: 'what',
        heading: 'What is deleted',
        blocks: [
          {
            ul: [
              '**Your account and everything in it**: your Library, reading sessions, ratings, reviews, Collections, name, profile photo, profile links, follows, follow requests, blocks, activity, buddy read memberships, messages and reactions, and your sign-in. It is removed from the database at once; your profile photo file is removed from storage first.',
              '**Voice recordings and photo notes**: the audio files of your voice messages and voice notes and the image files attached to your photo notes are removed from storage shortly after, normally within the hour.',
              '**On the device where you delete**: in the browser you delete from, the Library and everything else the app kept there are removed with the account; your theme choice stays. Other browsers or devices where you used the app may still hold their cached copy until you clear the site’s data or sign in again there.',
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
              '**Backups**: a nightly encrypted backup is deleted after 35 days, so a deleted account has left the backups within 35 days. Profile photos, voice recordings and photo notes are not part of the backups.',
              '**Error reports at Sentry**: 30 days; they hold no account id, so they cannot be tied to an account.',
              '**Contact messages sent to the issue tracker**: your messages and the queue reference in Supabase go with your account; the Linear issue they were copied to carries no name, email address or account id and is deleted on request (write to the address above and mention the message).',
              '**Reports other members sent about you**: if another member reported one of your messages or notes, the report stays in the moderation inbox after your account is deleted; it keeps your account id and the first 300 characters of the reported content. Reports you wrote yourself go with your account.',
              '**Buddy reads**: the room stays for its other members. The messages you wrote go with your account.',
              '**Waitlist entries**: if you left your email address on the waitlist, that entry is not tied to your account and stays after the account is deleted. Write to the email address above to have it removed.',
              '**A sign-up that was never confirmed**: removed after a day.',
            ],
          },
        ],
      },
    ],
  },
  de: {
    title: 'Konto löschen',
    lead: 'Du kannst dein BetterReads-Konto und alles darin selbst löschen, in der App oder per E-Mail. Hier steht, wie das geht und was mit deinen Daten passiert.',
    version: 'Stand: 23. Dezember 2026',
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
        id: 'email',
        heading: 'Per E-Mail löschen',
        blocks: [
          { p: `Du musst dich nicht anmelden und die App nicht nutzen, um die Löschung zu verlangen. Schreib von der E-Mail-Adresse deines Kontos an ${EMAIL_LINK} und sag mir, dass du es löschen möchtest. Ich bitte dich vielleicht, von dieser Adresse aus zu bestätigen; dann lösche ich das Konto und die unten beschriebenen Daten, einschließlich deines Profilfotos und der gespeicherten Dateien deiner Sprachnachrichten, Sprachnotizen und Foto-Notizen. Ich antworte und führe es innerhalb eines Monats aus (Art. 12 Abs. 3 DSGVO), normalerweise deutlich schneller.` },
          { p: 'Die [Datenschutzerklärung](/privacy) sagt alles Weitere dazu, welche Daten verarbeitet werden, wer sonst beteiligt ist und welche Rechte du hast.' },
        ],
      },
      {
        id: 'what',
        heading: 'Was gelöscht wird',
        blocks: [
          {
            ul: [
              '**Dein Konto und alles darin**: deine Bibliothek, Lesevorgänge, Bewertungen, Rezensionen, Sammlungen, dein Name, dein Profilfoto, deine Profil-Links, Follows, Follow-Anfragen, Blocks, Aktivität, Mitgliedschaften in Buddy-Reads, Nachrichten und Reaktionen und deine Anmeldung. Alles wird sofort aus der Datenbank entfernt; deine Profilfoto-Datei wird vorher aus dem Speicher entfernt.',
              '**Sprachaufnahmen und Foto-Notizen**: die Audiodateien deiner Sprachnachrichten und Sprachnotizen und die Bilddateien deiner Foto-Notizen werden kurz danach aus dem Speicher entfernt, normalerweise innerhalb einer Stunde.',
              '**Auf dem Gerät, auf dem du löschst**: in dem Browser, in dem du löschst, werden die Bibliothek und alles, was die App dort gespeichert hat, mit dem Konto entfernt; deine Designwahl bleibt. Andere Browser oder Geräte, auf denen du die App genutzt hast, können ihre zwischengespeicherte Kopie noch behalten, bis du dort die Website-Daten löschst oder dich erneut anmeldest.',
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
              '**Backups**: ein nächtliches verschlüsseltes Backup wird nach 35 Tagen gelöscht; ein gelöschtes Konto hat die Backups also nach 35 Tagen verlassen. Profilfotos, Sprachaufnahmen und Foto-Notizen sind nicht Teil der Backups.',
              '**Fehlerberichte bei Sentry**: 30 Tage; sie tragen keine Konto-Kennung und lassen sich keinem Konto zuordnen.',
              '**Über „Kontakt“ an das Issue-Tracking geschickte Nachrichten**: Deine Nachrichten und der Warteschlangen-Verweis in Supabase gehen mit deinem Konto; das Linear-Issue, in das sie kopiert wurden, enthält keinen Namen, keine E-Mail-Adresse und keine Konto-Kennung und wird auf Anfrage gelöscht (schreib an die oben genannte Adresse und nenne die Nachricht).',
              '**Meldungen anderer Mitglieder über dich**: hat ein anderes Mitglied eine deiner Nachrichten oder Notizen gemeldet, bleibt die Meldung nach dem Löschen deines Kontos im Moderations-Postfach; sie enthält deine Konto-Kennung und die ersten 300 Zeichen des gemeldeten Inhalts. Deine eigenen Meldungen gehen mit deinem Konto.',
              '**Buddy-Reads**: der Raum bleibt für die anderen Mitglieder. Die Nachrichten, die du geschrieben hast, gehen mit deinem Konto.',
              '**Wartelisteneinträge**: hast du deine E-Mail-Adresse auf der Warteliste hinterlassen, ist dieser Eintrag nicht an dein Konto gebunden und bleibt nach dem Löschen des Kontos bestehen. Schreib an die oben genannte E-Mail-Adresse, um ihn entfernen zu lassen.',
              '**Eine nie bestätigte Anmeldung**: wird nach einem Tag entfernt.',
            ],
          },
        ],
      },
    ],
  },
}
