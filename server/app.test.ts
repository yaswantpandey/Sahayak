import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from './app.ts';

test('hosted API fails closed without credentials', async (t) => {
  process.env.VERCEL = '1';
  const server = createApp().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  const health = await fetch(base + '/api/v1/health');
  assert.equal((await health.json()).status, 'ok');
  assert.match(health.headers.get('cache-control') || '', /no-store/);
  for (const path of ['me','admin/jobs','driver/jobs','mechanic/jobs','notifications']) {
    const res = await fetch(base + '/api/v1/' + path);
    assert.equal(res.status, 401, path);
  }
  const otp = await fetch(base + '/api/v1/auth/otp/request', { method: 'POST' });
  assert.equal(otp.status, 503);
  assert.ok(!('devOtpPreview' in await otp.json()));
  const exchange = await fetch(base + '/api/v1/auth/supabase/exchange', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'admin', accessToken: 'invalid' })
  });
  assert.equal(exchange.status, 401);
  const callback = await fetch(base + '/auth/callback');
  assert.match(await callback.text(), /SUPABASE_OAUTH_CALLBACK/);
});
