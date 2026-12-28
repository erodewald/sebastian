import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { type Handler, json, seedAccess, stubFor, tokens, wire } from './helpers';

const DEVICE = '11111111-2222-3333-4444-555555555555';
let app: ReturnType<typeof createApp>;
let sign: (claims: Record<string, unknown>) => Promise<string>;

beforeAll(async () => {
  const kp = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...(await exportJWK(kp.publicKey)), kid: 'k1', alg: 'RS256' };
  app = createApp({ accessKeys: createLocalJWKSet({ keys: [jwk] }) });
  sign = (claims) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer('https://test.cloudflareaccess.com')
      .setAudience('test-aud')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(kp.privateKey as CryptoKey);
});

async function setup(iaid: string, handler: Handler) {
  const stub = stubFor(iaid);
  await stub.completeAuth(iaid, tokens(1));
  const sebToken = await seedAccess(iaid, 'bridge@x', `loc-${iaid}`);
  return { stub, sebToken, calls: await wire(stub, handler) };
}

async function post(
  iaid: string,
  body: unknown,
  opts: { sebToken?: string; email?: string; deviceId?: string } = {},
) {
  const jwt = await sign(
    opts.email ? { email: opts.email, sub: opts.email } : { common_name: 'ha.access' },
  );
  const ctx = createExecutionContext();
  const res = await app.fetch(
    new Request(
      `https://sebastian.baltar.media/api/virtual-devices/${opts.deviceId ?? DEVICE}/events`,
      {
        method: 'POST',
        headers: {
          'cf-access-jwt-assertion': jwt,
          'x-seb-install': iaid,
          'content-type': 'application/json',
          ...(opts.sebToken ? { 'x-seb-token': opts.sebToken } : {}),
        },
        body: JSON.stringify(body),
      },
    ),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

const event = { capability: 'example.visit', attribute: 'visitor', value: 'Cat' };

describe('virtual device events', () => {
  it('sends every event in one call, metered as bridge', async () => {
    const { stub, sebToken, calls } = await setup('ia-vd1', () => json({ stateChanges: [true] }));
    const weight = { capability: 'example.visit', attribute: 'weight', value: 10.5, unit: 'lb' };
    const res = await post('ia-vd1', { events: [event, weight] }, { sebToken });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deviceId: DEVICE, sent: 2 });

    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]?.url ?? '').pathname).toBe(`/v1/virtualdevices/${DEVICE}/events`);
    expect(calls[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      deviceEvents: [
        { component: 'main', ...event },
        { component: 'main', ...weight },
      ],
    });
    expect((await stub.budget()).byCategoryToday.bridge).toBe(1);
  });

  it('reports what SmartThings said when it refuses', async () => {
    const { sebToken } = await setup('ia-vd2', () => json({ message: 'missing scope' }, 403));
    const res = await post('ia-vd2', { events: [event] }, { sebToken });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      error: 'smartthings_rejected',
      detail: expect.stringContaining('HTTP 403'),
    });
  });

  it('refuses bad input without calling SmartThings', async () => {
    const { sebToken, calls } = await setup('ia-vd3', () => json({}));
    for (const body of [
      {},
      { events: [] },
      { events: Array.from({ length: 21 }, () => event) },
      { events: [{ ...event, value: { nested: true } }] },
    ])
      expect((await post('ia-vd3', body, { sebToken })).status).toBe(400);
    expect(
      (await post('ia-vd3', { events: [event] }, { sebToken, deviceId: 'not-a-uuid' })).status,
    ).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('needs a personal token, and the editor role', async () => {
    const { calls } = await setup('ia-vd4', () => json({}));
    expect((await post('ia-vd4', { events: [event] })).status).toBe(401);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users (email, is_admin, created_at, last_seen_at) VALUES ('viewer@x', 0, 0, 0)",
      ),
      env.DB.prepare(
        "INSERT INTO install_members (installed_app_id, email, role, added_at) VALUES ('ia-vd4', 'viewer@x', 'viewer', 0)",
      ),
    ]);
    expect((await post('ia-vd4', { events: [event] }, { email: 'viewer@x' })).status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});
