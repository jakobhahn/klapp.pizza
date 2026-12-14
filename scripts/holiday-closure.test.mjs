import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import closure from '../holiday-closure.js';
import rules from '../api/_reservation-rules.js';
import capabilitiesHandler from '../api/reservations/capabilities.js';

const require = createRequire(import.meta.url);
const html = readFileSync('index.html', 'utf8');
const sharedScript = readFileSync('holiday-closure.js', 'utf8');
const reservationScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(([, script]) => script)
  .find((script) => script.includes("getElementById('reservierungsformular')"));
const selectedDate = '2026-12-24';

function response() {
  return {
    status(code) { this.statusCode = code; return this; },
    setHeader() {},
    send(value) { this.body = JSON.parse(value); }
  };
}

test('date rule blocks every date in the holiday period, but neither adjacent date', () => {
  const start = Date.UTC(2026, 11, 20);
  const end = Date.UTC(2027, 0, 5);
  for (let day = start; day <= end; day += 86400000) {
    const date = new Date(day).toISOString().slice(0, 10);
    assert.ok(closure.isClosed(date), date);
    assert.deepEqual(rules.getOpenTimesForDate(date), [], date);
  }
  assert.equal(closure.isClosed('2026-12-19'), false);
  assert.equal(closure.isClosed('2027-01-06'), false);
  assert.equal(closure.isClosed('2027-12-24'), false);
  assert.equal(rules.getOpenTimesForDate('2026-12-19')[0], '17:00');
  assert.equal(rules.getOpenTimesForDate('2027-01-06')[0], '17:00');
  assert.equal(rules.getOpenTimesForDate('2027-01-07')[0], '12:00');
});

test('public notice automatically hides at midnight Berlin on the reopening date', () => {
  assert.ok(closure.shouldShowNotice(new Date('2027-01-05T22:59:59Z')));
  assert.ok(!closure.shouldShowNotice(new Date('2027-01-05T23:00:00Z')));
});

test('capabilities returns no available times during closure and normal times on reopening', () => {
  for (const [date, count] of [['2026-12-24', 0], ['2027-01-06', 20]]) {
    const res = response();
    capabilitiesHandler({ method: 'GET', query: { date } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.requested_date, date);
    assert.equal(res.body.available_times.length, count);
  }
});

test('new reservation POST is rejected before any database or email operation', async () => {
  const mailId = require.resolve('../api/_mailer.js');
  const dbId = require.resolve('../api/_supabase.js');
  const handlerId = require.resolve('../api/reservations.js');
  const originals = new Map([mailId, dbId, handlerId].map((id) => [id, require.cache[id]]));
  let dbCalls = 0;
  let mailCalls = 0;
  require.cache[mailId] = {
    exports: {
      hasMailConfig: () => { mailCalls += 1; return false; }
    }
  };
  require.cache[dbId] = {
    exports: {
      readJsonBody: (req) => req.body,
      sendJson: (res, code, payload) => res.status(code).send(JSON.stringify(payload)),
      supabaseFetch: async () => { dbCalls += 1; throw new Error('Unexpected database call'); }
    }
  };
  delete require.cache[handlerId];
  try {
    const post = require(handlerId);
    const res = response();
    await post({ method: 'POST', body: {
      guest_name: 'Local test only',
      guest_phone: '000',
      guest_email: 'test@example.invalid',
      party_size: 2,
      area: 'innen',
      reservation_date: selectedDate,
      reservation_time: '18:00'
    } }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(dbCalls, 0);
    assert.equal(mailCalls, 0);
  } finally {
    for (const [id, original] of originals) {
      if (original) require.cache[id] = original;
      else delete require.cache[id];
    }
  }
});

test('website notice and date input use the shared rule and do not send a closure-date request', async () => {
  assert.match(html, /id="holiday-closure-notice"[^>]*>[^<]+5\. Januar 2027[^<]+6\. Januar/);
  assert.ok(html.indexOf('<script src="holiday-closure.js"></script>') < html.indexOf(reservationScript));
  const elements = new Map();
  function element() {
    return {
      value: '',
      children: [],
      events: {},
      set innerHTML(_) { this.children = []; this.value = ''; },
      setAttribute() {},
      querySelector() { return null; },
      appendChild(child) { this.children.push(child); },
      addEventListener(event, callback) { this.events[event] = callback; }
    };
  }
  const document = {
    documentElement: {},
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() { return element(); }
  };
  const ctx = { document, navigator: { languages: ['de'] },
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : ['2026-12-14T12:00:00Z'])); } },
    fetch: () => assert.fail('Unexpected outbound reservation request')
  };
  ctx.window = ctx;
  runInNewContext(sharedScript, ctx);
  runInNewContext(reservationScript, ctx);

  assert.equal(document.getElementById('holiday-closure-notice').hidden, false);
  const date = document.getElementById('datum');
  date.value = selectedDate;
  date.events.change();
  assert.equal(document.getElementById('uhrzeit').children.length, 0);
  assert.match(document.getElementById('uhrzeit-hinweis').textContent, /Betriebsferien/);
  await document.getElementById('reservierungsformular').events.submit({ preventDefault() {} });
  assert.match(document.getElementById('reservierungs-status').textContent, /Betriebsferien/);

  date.value = '2027-01-06';
  date.events.change();
  assert.equal(document.getElementById('uhrzeit').children[0].value, '17:00');
});
