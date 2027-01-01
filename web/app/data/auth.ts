import { isAuthRetryableFetchError, type SupabaseClient, type User } from '@supabase/supabase-js'
import { clearAvatarFolder } from './avatar'
import { clearMemberCollectionCovers } from './collectionCover'

/**
 * Every way the access flow can fail, as a stable code. The data layer never
 * words an error: the screens map a code to copy (`auth.error.<code>` in the
 * message file), and a native port maps the same codes to its own strings.
 */
export type AuthErrorCode =
  /** Sign-up without an invite code. */
  | 'invite_required'
  /** Nobody handed that code out. */
  | 'invite_invalid'
  | 'invite_expired'
  /** Used as often as its limit allows. */
  | 'invite_exhausted'
  /** The code was live when the mail was requested and is not any more at verify. */
  | 'invite_gone'
  /**
   * Wrong, expired or already used. GoTrue answers all three identically
   * (`otp_expired`) on purpose, so the endpoint cannot be used to probe codes.
   */
  | 'code_invalid'
  /**
   * Another code was asked for inside the window the server allows one in (a resend tapped
   * twice, a sign-in right after a sign-out): the one just mailed still works. The screens
   * word it with the seconds left (`utils/codeCooldown.ts`).
   */
  | 'code_just_sent'
  /** Too many requests, or too many mails for the project at once: wait a moment. */
  | 'rate_limited'
  | 'email_invalid'
  /** The build has no Supabase URL or key. */
  | 'not_configured'
  /**
   * The request never reached the server (no network, a connection that answers nothing).
   * Retryable: try again once the connection is back.
   */
  | 'offline'
  | 'unknown'

/** Why deleting the account did not happen: no connection, or anything else the server refused. */
export type DeleteAccountError = 'offline' | 'unknown'

export type AuthResult = { error: AuthErrorCode | null }

/**
 * What asking for a code can come back as. An address nobody has an account
 * for is not a failure — it is the branch into sign-up — so it carries no error.
 */
export type CodeRequest =
  | { kind: 'sent' }
  | { kind: 'unknownEmail' }
  | { kind: 'error'; code: AuthErrorCode }

/**
 * Who is signed in. Only what the app shows; the token never leaves the client.
 * `name`: the first name she gave for the greeting (and the avatar), if any.
 */
export type Member = { id: string; email: string; name?: string; createdAt?: string }

/** The languages a mail is written in (the app's own: utils/locale.ts). */
export type MailLocale = 'en' | 'de'

/** The longest name the greeting takes. */
export const MEMBER_NAME_MAX = 40

/**
 * A name as it is kept: trimmed, inner runs of spaces made one, at most
 * `MEMBER_NAME_MAX` characters; nothing left means no name.
 */
export function cleanName(raw: string | null | undefined): string | null {
  const name = [...(raw ?? '').trim().replace(/\s+/gu, ' ')].slice(0, MEMBER_NAME_MAX).join('').trim()
  return name || null
}

/**
 * The member a Supabase user is. The name lives in the account's own metadata
 * (`user_metadata.name`, set by `setName`): one optional field needs no table.
 * `createdAt` is the auth account's server-side `created_at`, kept so the
 * feature intro can wait until the account is a day old; absent when unknown.
 */
export function memberOf(user: User | null | undefined): Member | null {
  if (!user?.email) return null
  const name = cleanName(typeof user.user_metadata?.name === 'string' ? user.user_metadata.name : null)
  const createdAt = typeof user.created_at === 'string' && user.created_at.trim() ? user.created_at : undefined
  return {
    id: user.id,
    email: user.email,
    ...(name ? { name } : {}),
    ...(createdAt ? { createdAt } : {}),
  }
}

type AuthFailure = { message: string; code?: string }

/**
 * Turns what GoTrue and the signup gate (supabase/migrations) say into a stable
 * code. GoTrue does not pass a trigger's message on: it answers
 * `unexpected_failure` with a wording of its own, one per place where the gate
 * can refuse. Both mean the invite gate and nothing else — it is the only thing
 * hanging off those two writes.
 */
export function mapAuthError(failure: AuthFailure): AuthErrorCode {
  const m = failure.message.toLowerCase()
  if (m.includes('invite_code_required')) return 'invite_required'
  if (m.includes('invite_code_invalid')) return 'invite_invalid'
  if (m.includes('invite_code_expired')) return 'invite_expired'
  if (m.includes('invite_code_exhausted')) return 'invite_exhausted'

  // At verify: the address was proved but the invite behind it is gone.
  if (m.includes('error confirming user')) return 'invite_gone'
  // At sign-up the form has pre-flighted the code, so this is the narrow race
  // where it goes stale in between.
  if (m.includes('database error saving new user')) return 'invite_invalid'

  // The invite check's own limit (supabase/migrations, `rate_limited` PT429): too many checks from
  // one address. The same wait-a-moment as GoTrue's rate limits, so the same code.
  if (failure.code === 'PT429' || m.includes('rate_limited')) return 'rate_limited'

  // One mail per address per `max_frequency`: GoTrue words it "For security purposes, you can only
  // request this after N seconds" under `over_email_send_rate_limit`, the same code it gives the
  // project-wide hourly cap ("email rate limit exceeded"), which is not the member's to wait out.
  if (
    (failure.code === 'over_email_send_rate_limit' && !m.includes('email rate limit exceeded')) ||
    (!failure.code && m.includes('for security purposes'))
  ) {
    return 'code_just_sent'
  }
  if (
    failure.code === 'over_email_send_rate_limit' ||
    failure.code === 'over_request_rate_limit' ||
    m.includes('rate limit') ||
    m.includes('too many requests') ||
    m.includes('for security purposes')
  ) {
    return 'rate_limited'
  }
  if (failure.code === 'otp_expired' || m.includes('expired') || (m.includes('invalid') && m.includes('token'))) {
    return 'code_invalid'
  }
  if (failure.code === 'email_address_invalid' || failure.code === 'validation_failed') {
    return 'email_invalid'
  }
  return 'unknown'
}

/**
 * A fetch that never got an answer (no network, a dead connection): the failure is the
 * connection, not the address or the code (`AuthRetryableFetchError` with status 0; a server
 * refusal answers with its status, so it is not offline). The waitlist's rule, applied to auth.
 */
function isOfflineFailure(failure: unknown): boolean {
  return isAuthRetryableFetchError(failure) && (failure as { status: number }).status === 0
}

/** `mapAuthError`, with the network's own failure read first. */
export function mapAuthFailure(failure: AuthFailure): AuthErrorCode {
  return isOfflineFailure(failure) ? 'offline' : mapAuthError(failure)
}

/**
 * How GoTrue words "I will not create an account for this address" when
 * `shouldCreateUser` is false. The screens turn it into the sign-up step rather
 * than into a sentence, so it is recognised rather than mapped.
 */
function isUnknownEmail(failure: AuthFailure): boolean {
  const m = failure.message.toLowerCase()
  return (
    failure.code === 'otp_disabled' ||
    m.includes('signups not allowed') ||
    m.includes('signup is disabled')
  )
}

/**
 * What the app asks of Supabase Auth. Framework-free so the rules run against
 * a real local stack in plain Node (web/tests): the session store owns state,
 * this owns the calls.
 */
export function createAuth(client: SupabaseClient) {
  return {
    /**
     * The sign-in screen, and the resend button on both flows: mail a code to an
     * address that already has an account, never create one. Once a sign-up has
     * asked for its first code the account exists, so resending is this call in
     * either flow.
     */
    async requestCode(email: string): Promise<CodeRequest> {
      const { error } = await client.auth.signInWithOtp({
        email: email.trim(),
        // Signing in must never quietly create an account: the invite code is
        // the only door in, and an unknown address is answered with the sign-up
        // step instead of an error.
        options: { shouldCreateUser: false },
      })
      if (!error) return { kind: 'sent' }
      if (isUnknownEmail(error)) return { kind: 'unknownEmail' }
      return { kind: 'error', code: mapAuthFailure(error) }
    },

    /** New member: check the invite, then create the account and mail a code. */
    async requestSignUpCode({
      email,
      inviteCode,
      locale,
    }: {
      email: string
      inviteCode: string
      /**
       * The language the app shows now. It goes into the new account's metadata, which is what the code's
       * mail is written from: Auth ignores `data` for an address that already has an account, so this is
       * the only moment a first mail can be German, and `saveLocale` keeps it right afterwards.
       */
      locale?: MailLocale
    }): Promise<AuthResult> {
      const code = inviteCode.trim()
      if (!code) return { error: 'invite_required' }

      // Pre-flight, so a wrong code fails against the field that caused it and no account is created a moment before the trigger would roll it back; the trigger still enforces the same rules when the account is created.
      // The rpc throws on a fetch that never got an answer (postgrest-js does not wrap it): the connection, not the code.
      let status: string | null
      let rpcError: { message: string; code?: string } | null
      try {
        const { data, error } = await client.rpc('invite_code_status', { p_code: code })
        status = (data ?? null) as string | null
        rpcError = error as { message: string; code?: string } | null
      } catch {
        return { error: 'offline' }
      }
      if (rpcError) return { error: mapAuthError(rpcError) }
      if (status === 'missing') return { error: 'invite_required' }
      if (status === 'expired') return { error: 'invite_expired' }
      if (status === 'exhausted') return { error: 'invite_exhausted' }
      if (status !== 'valid') return { error: 'invite_invalid' }

      const { error } = await client.auth.signInWithOtp({
        email: email.trim(),
        options: { shouldCreateUser: true, data: locale ? { invite_code: code, locale } : { invite_code: code } },
      })
      return { error: error ? mapAuthFailure(error) : null }
    },

    /** Both flows end here: the six digits from the mail. */
    async verifyCode(email: string, code: string): Promise<AuthResult> {
      const { error } = await client.auth.verifyOtp({
        email: email.trim(),
        token: code.trim(),
        type: 'email',
      })
      return { error: error ? mapAuthFailure(error) : null }
    },

    /** The session stored on this device, if any. Read locally; no round trip. */
    async currentMember(): Promise<Member | null> {
      const { data } = await client.auth.getSession()
      return memberOf(data.session?.user)
    },

    /**
     * `currentMember`, and whether the answer is only for want of a server: a stored session whose access token has expired is renewed first, and without a connection that fails (after about half a minute of retries).
     * Then nobody is signed in as far as Supabase can say, yet the session is still on the device and will be renewed once the connection is back (issue #15: the app opens offline).
     */
    async restoreMember(): Promise<{ member: Member | null; unreachable: boolean }> {
      const { data, error } = await client.auth.getSession()
      const member = memberOf(data.session?.user)
      return { member, unreachable: !member && isAuthRetryableFetchError(error) }
    },

    /**
     * Hears about sign-ins and sign-outs wherever they happen (a token that
     * could not be refreshed, a sign-out in another tab). Returns the way to
     * stop listening.
     */
    onMemberChange(listener: (member: Member | null) => void): () => void {
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        listener(memberOf(session?.user))
      })
      return () => data.subscription.unsubscribe()
    },

    /**
     * Sets the first name the greeting uses, or clears it (null or blank).
     * Refused offline before anything is sent (`online`), as every write is.
     * Returns the member as the server now has it.
     */
    async setName(
      name: string | null,
      { online = () => true }: { online?: () => boolean } = {},
    ): Promise<{ member: Member | null; error: AuthErrorCode | 'offline' | null }> {
      if (!online()) return { member: null, error: 'offline' }
      const { data, error } = await client.auth.updateUser({ data: { name: cleanName(name) } })
      if (error) return { member: null, error: mapAuthError(error) }
      return { member: memberOf(data.user), error: null }
    },

    /**
     * Keeps the account's mail language right: `user_metadata.locale`, the key the sign-in code's template branches on (supabase/templates/magic_link.html). The language itself is a setting of the device (utils/locale.ts); this copies it to the account, so a sign-in code asked for from a signed-out device comes in the language the member last used.
     * Reads the session on the device first and asks the network only when the account holds another value, so a start costs nothing once it is in step. Never throws: offline or refused, the next start tries again.
     */
    async saveLocale(locale: MailLocale): Promise<'saved' | 'unchanged' | 'failed'> {
      try {
        const { data } = await client.auth.getSession()
        if (!data.session) return 'failed'
        if (data.session.user.user_metadata?.locale === locale) return 'unchanged'
        const { error } = await client.auth.updateUser({ data: { locale } })
        return error ? 'failed' : 'saved'
      } catch {
        return 'failed'
      }
    },

    /** Ends the session on this device and revokes it on the server. */
    async signOut(): Promise<void> {
      await client.auth.signOut()
    },

    /**
     * Deletes the signed-in member completely (issue #101): `delete_my_account` removes the sign-in and, by cascade, everything the member owns; shared Catalogue books, the Goodreads cache and the invite codes stay. Online only, refused before anything is sent otherwise (`online`).
     * On success the session is dropped from this device too (`scope: 'local'`: the server has no session left to revoke). Nothing is removed when it fails, except perhaps her profile photo (#156): Storage files can only be deleted through the Storage API, so her folder in `avatars` is emptied first (the account stops naming a photo before its files go), and the database refuses the deletion (`photo_remains`) while anything is left.
     */
    async deleteAccount({ online = () => true }: { online?: () => boolean } = {}): Promise<{ error: DeleteAccountError | null }> {
      if (!online()) return { error: 'offline' }
      const { data } = await client.auth.getSession()
      const memberId = data.session?.user.id
      if (memberId) {
        const unset = await client.rpc('set_avatar', { p_path: null })
        if (unset.error) return { error: unset.status ? 'unknown' : 'offline' }
        if (!(await clearAvatarFolder(client, memberId))) return { error: 'unknown' }
        // The database does not refuse remaining Collection covers in this cut: clear her folder best effort.
        await clearMemberCollectionCovers(client, memberId)
      }
      const { error, status } = await client.rpc('delete_my_account')
      if (error) return { error: status ? 'unknown' : 'offline' }
      await client.auth.signOut({ scope: 'local' })
      return { error: null }
    },
  }
}

export type Auth = ReturnType<typeof createAuth>
