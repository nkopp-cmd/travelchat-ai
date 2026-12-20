import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkSourceDatabase } from './source-database.mjs';
const token = 'private-fixture-token';
const d1Url = 'https://api.cloudflare.com/client/v4/accounts/664f242340bcec2f32daaeee15f58bde/d1/database/f1cc916b-5606-443f-9c4f-695c4ccc4a63/query';
const ok = () => new Response(JSON.stringify({ success: true, errors: [], result: [{ success: true, results: [] }] }), { status: 200 });

test('one bounded read-only D1 query, pinned to the production database, no redirects', async () => {
  let calls = 0;
  const report = await checkSourceDatabase(token, async (url, options) => {
    calls++;
    assert.equal(url, d1Url);
    assert.equal(options.method, 'POST'); assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers.authorization, 'Bearer private-fixture-token');
    assert.deepEqual(JSON.parse(options.body), { sql: 'SELECT 1 FROM legacy_subscriptions LIMIT 0' });
    assert.match(JSON.parse(options.body).sql, /^SELECT [^;]+ LIMIT 0$/);
    return ok();
  });
  assert.equal(calls, 1); assert.equal(report.usable, true); assert.equal(report.source, 'd1');
  assert.equal(report.reason, 'billing_query_available');
  assert.equal(report.scope, 'one_read_only_billing_query_not_checkout_or_data_parity');
  assert.doesNotMatch(JSON.stringify(report), /private-fixture|legacy_subscriptions/);
});
test('a missing token refuses without network access', async () => {
  for (const value of [undefined, '', '  ', 42]) {
    const report = await checkSourceDatabase(value, () => { throw Error('network must not run'); });
    assert.equal(report.usable, false); assert.equal(report.reason, 'source_configuration_unavailable');
  }
});
test('HTTP failures and rejected queries remain failures without error text or retry', async () => {
  for (const status of [400, 401, 403, 429, 500, 503]) {
    let calls = 0;
    const report = await checkSourceDatabase(token, async () => {
      calls++; return new Response('private-fixture-token private@example.com private-row', { status });
    });
    assert.equal(calls, 1); assert.equal(report.usable, false); assert.equal(report.status, status);
    assert.equal(report.reason, 'billing_query_failed');
    assert.doesNotMatch(JSON.stringify(report), /private-fixture|private@|private-row/);
  }
  for (const body of ['not json private-row', JSON.stringify({ success: false, errors: [{ message: 'no such table private-row' }] }),
    JSON.stringify({ success: true, result: [{ success: false }] })]) {
    const report = await checkSourceDatabase(token, async () => new Response(body, { status: 200 }));
    assert.equal(report.usable, false); assert.equal(report.reason, 'billing_query_rejected');
    assert.doesNotMatch(JSON.stringify(report), /private-row/);
  }
});
test('transport exceptions discard raw error text without retry', async () => {
  let calls = 0;
  const report = await checkSourceDatabase(token, async () => {
    calls++; throw Error('private-fixture-token private@example.com');
  });
  assert.equal(calls, 1); assert.equal(report.status, null); assert.equal(report.usable, false);
  assert.equal(report.reason, 'billing_query_failed_or_timed_out');
  assert.doesNotMatch(JSON.stringify(report), /private-fixture|private@/);
});
test('actual CLI fails when public pages and logs pass but the database is unavailable', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'localley-source-health-'));
  try {
    const preload = `globalThis.fetch=async (url)=>{
      if(String(url).includes('/d1/database/'))return new Response('private-row',{status:503});
      if(String(url).endsWith('/script-settings'))return new Response(JSON.stringify({success:true,result:{observability:{enabled:true,head_sampling_rate:1,logs:{enabled:true,head_sampling_rate:1,invocation_logs:true,persist:true}}}}));
      if(String(url).includes('/telemetry/query'))return new Response(JSON.stringify({success:true,result:{run:{status:'COMPLETED'},events:{count:0,events:[]}}}));
      if(String(url).includes('/api/cities?'))return new Response(JSON.stringify({success:true,total:1,cities:[{slug:'seoul',spotCount:1,status:'beta'}]}));return new Response('ok');};`;
    const path = join(directory, 'report.json');
    const run = spawnSync(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
      resolve('scripts/check-production-health.mjs'), '--source-check', '--report', path],
    { cwd: directory, env: { ...process.env, CLOUDFLARE_API_TOKEN: 'private-cf-token' }, encoding: 'utf8' });
    assert.equal(run.status, 1, run.stderr);
    const report = JSON.parse(await readFile(path, 'utf8'));
    assert.ok(report.health.every(r => r.status === 200)); assert.equal(report.logs.available, true);
    assert.equal(report.sourceDatabase.usable, false); assert.equal(report.sourceDatabase.reason, 'billing_query_failed');
    assert.doesNotMatch(JSON.stringify(report) + run.stdout + run.stderr, /private-cf-token|private-row/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('installed unit opts into source checking from the stable app checkout', async () => {
  const unit = await readFile('ops/localley-user-health.service', 'utf8');
  assert.match(unit, /WorkingDirectory=\/home\/dev\/projects\/CyberLink\/apps\/Localley/);
  assert.match(unit, /ExecStart=.*check-production-health\.mjs --source-check/);
  assert.doesNotMatch(unit, /worktrees|SERVICE_ROLE_KEY|SUPABASE/);
});
