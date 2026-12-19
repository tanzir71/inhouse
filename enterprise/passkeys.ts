import { verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { identity, personnel } from './access.js'
import { journal } from './audit.js'
import { type Answer, type Auth, type Row, ActionError, denied, digest, missing, now, token } from './core.js'
import { type Database, company } from './database.js'
import { limit, sessionFor } from './sessions.js'

export async function passkeyEnabled(db: Database) {
  return process.env.INHOUSE_PASSKEYS === '1' && (await db.setting('public_url', '')).startsWith('https://')
}
export async function passkey(
  db: Database,
  auth: Auth,
  body: Row,
  step: string,
  address: string,
  origin?: string,
  device = '',
): Promise<Answer> {
  await db.accessLock()
  if (!(await passkeyEnabled(db)) || auth.link || auth.bearer) denied()
  const rp = new URL(await db.setting('public_url'))
  if (origin !== rp.origin) denied()
  const register = !['login', 'verify'].includes(step)
  const who = register ? await identity(db, auth) : null
  if (register && !who?.session) denied()
  const existing = () =>
    db.all('SELECT id,made_at FROM passkey WHERE person_id=? AND revoked_at IS NULL', [who?.id])
  if (step === 'list') return { ok: true, keys: await existing() }
  if (step === 'remove') {
    if (
      !(
        await db.sql('UPDATE passkey SET revoked_at=? WHERE id=? AND person_id=? AND revoked_at IS NULL', [
          now(),
          body.id,
          who!.id,
        ])
      ).rowCount
    )
      missing()
    return journal(db, who!, 'system.remove_passkey', { ok: true }, {}, [], 'Removed a passkey')
  }
  if (['login', 'register'].includes(step)) {
    if (!(await limit(db, 'passkey', address, 60, 3600))) denied()
    const challenge = token()
    await db.sql('DELETE FROM credential_challenge WHERE ends_at<=?', [now()])
    await db.add('credential_challenge', {
      hash: digest(challenge),
      person_id: who?.id ?? null,
      binding: who?.session ?? null,
      purpose: register ? 'create' : 'get',
      ends_at: now(180),
    })
    const options: Row = { challenge, timeout: 120000 }
    if (who)
      Object.assign(options, {
        rp: { id: rp.hostname, name: (await company(db)).name },
        user: { id: Buffer.from(who.id!).toString('base64url'), name: who.name, displayName: who.name },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        attestation: 'none',
        authenticatorSelection: {
          residentKey: 'required',
          requireResidentKey: true,
          userVerification: 'required',
        },
        excludeCredentials: (await existing()).map((k) => ({ id: k.id, type: 'public-key' })),
      })
    else Object.assign(options, { rpId: rp.hostname, userVerification: 'required' })
    return { ok: true, options }
  }
  if (!['save', 'verify'].includes(step)) missing()
  const { challenge, id, clientDataJSON, attestationObject, authenticatorData, signature, userHandle } = body
  if (typeof challenge !== 'string') denied()
  const job = await db.one('DELETE FROM credential_challenge WHERE hash=? AND ends_at>? RETURNING *', [
    digest(challenge),
    now(),
  ])
  // Validation failures must still commit the consumed challenge.
  try {
    return await db.atomic(async () => {
      if (
        !job ||
        job.purpose !== (register ? 'create' : 'get') ||
        job.binding !== (who?.session ?? null) ||
        job.person_id !== (who?.id ?? null) ||
        body.type !== 'public-key' ||
        typeof id !== 'string' ||
        !id ||
        id.length > 1364
      )
        denied()
      const options = {
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rp.hostname,
        requireUserVerification: true,
      }
      const common = { type: 'public-key' as const, id, rawId: id, clientExtensionResults: {} }
      if (who) {
        const result = await verifyRegistrationResponse({
          ...options,
          response: { ...common, response: { clientDataJSON, attestationObject } },
          supportedAlgorithmIDs: [-7],
        }).catch(() => denied())
        const key = result.registrationInfo?.credential
        if (!result.verified || !key || key.id !== id) denied()
        await db.add('passkey', {
          id,
          person_id: who.id,
          public_key: Buffer.from(key.publicKey).toString('base64url'),
          counter: key.counter,
          made_at: now(),
        })
        return journal(db, who, 'system.passkey', { ok: true }, {}, [], 'Added a passkey')
      }
      const key =
        (await db.one('SELECT * FROM passkey WHERE id=? AND revoked_at IS NULL FOR UPDATE', [id])) ?? denied()
      if (userHandle !== Buffer.from(key.person_id).toString('base64url')) denied()
      const result = await verifyAuthenticationResponse({
        ...options,
        response: { ...common, response: { clientDataJSON, authenticatorData, signature, userHandle } },
        credential: {
          id,
          publicKey: Uint8Array.from(Buffer.from(key.public_key, 'base64url')),
          counter: key.counter,
        },
      }).catch(() => denied())
      if (!result.verified) denied()
      const person = await personnel(db, key.person_id)
      await db.update('passkey', id, { counter: result.authenticationInfo.newCounter })
      await journal(db, person, 'system.sign_in', { ok: true }, {}, [], 'Signed in with a passkey')
      return sessionFor(db, key.person_id, !!body.shared, device)
    })
  } catch (e) {
    if (e instanceof ActionError) return e.answer
    throw e
  }
}
