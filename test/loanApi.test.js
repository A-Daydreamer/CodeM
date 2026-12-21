'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { ApiServer } = require('../src/api/server');
const { LoanStore } = require('../src/services/loanStore');

const NOW = '2026-12-21T04:00:00.000Z';
const TODAY = Date.parse('2026-12-20T16:00:00.000Z');
const DAY = 86400000;

function due(days) {
  return new Date(TODAY + days * DAY + 15 * 3600000).toISOString();
}

function makeLoan(overrides = {}) {
  return {
    id: 'L1001', reader_id: 'R1001', book_id: 'B1', copy_id: 'C1',
    borrowed_at: due(-20), due_at: due(2), returned_at: null,
    status: 'ACTIVE', renewal_count: 0, version: 1, ...overrides,
  };
}

async function withServer({ loans = [makeLoan()], reservations = [] } = {}, fn) {
  const loanStore = new LoanStore({
    books: [{ id: 'B1', title: '接口测试图书', author: '测试作者' }],
    loans,
    reservations,
  });
  const server = new ApiServer({ port: 0, loanStore, now: NOW });
  const addr = await server.listen(0);
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(base);
  } finally {
    await server.close();
  }
}

async function jsonFetch(base, path, options) {
  const response = await fetch(base + path, options);
  const body = await response.json();
  return { response, body };
}

function renewOptions(body = { version: 1 }) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

test('GET /me/loans 返回排序、临期提醒、可续借状态和版本', async () => {
  await withServer({
    loans: [
      makeLoan({ id: 'L_LATE', due_at: due(-1) }),
      makeLoan({ id: 'L_SOON', due_at: due(3) }),
      makeLoan({ id: 'L_RETURNED', returned_at: NOW, status: 'RETURNED' }),
    ],
  }, async (base) => {
    const { response, body } = await jsonFetch(base, '/me/loans');
    assert.equal(response.status, 200);
    assert.deepEqual(body.loans.map((loan) => loan.id), ['L_LATE', 'L_SOON']);
    assert.equal(body.loans[1].due_reminder, true);
    assert.equal(body.loans[1].can_renew, true);
    assert.equal(body.loans[1].version, 1);
    assert.equal(body.loans[1].title, '接口测试图书');
  });
});

test('POST /me/loans/:id/renew 成功后返回新日期、次数和版本', async () => {
  await withServer({}, async (base) => {
    const oldDue = due(2);
    const { response, body } = await jsonFetch(
      base,
      '/me/loans/L1001/renew',
      renewOptions()
    );
    assert.equal(response.status, 200);
    assert.equal(body.old_due_at, oldDue);
    assert.equal(body.new_due_at, new Date(Date.parse(oldDue) + 30 * DAY).toISOString());
    assert.equal(body.due_date, '2027-01-22');
    assert.equal(body.renewal_count, 1);
    assert.equal(body.version, 2);
    assert.equal(body.loan.version, 2);
    assert.equal(body.loan.due_at, body.new_due_at);
    assert.match(body.message, /2027-01-22/);

    const list = await jsonFetch(base, '/me/loans');
    assert.equal(list.body.loans[0].due_at, body.new_due_at);
  });
});

test('预约冲突返回 409、原日期和 can_retry=false，且不更新数据', async () => {
  const reservation = {
    id: 'RS1', book_id: 'B1', reader_id: 'R2', status: 'WAITING',
    created_at: NOW, expires_at: null,
  };
  await withServer({ reservations: [reservation] }, async (base) => {
    const { response, body } = await jsonFetch(
      base,
      '/me/loans/L1001/renew',
      renewOptions()
    );
    assert.equal(response.status, 409);
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'RESERVED_BY_OTHERS');
    assert.equal(body.error.due_at, due(2));
    assert.equal(body.error.can_retry, false);
    assert.equal(body.due_at, due(2));

    const list = await jsonFetch(base, '/me/loans');
    assert.equal(list.body.loans[0].due_at, due(2));
    assert.equal(list.body.loans[0].version, 1);
    assert.equal(list.body.loans[0].can_renew, false);
  });
});

test('同版本重复提交返回 RENEWAL_CONFLICT；他人或不存在返回统一 404', async () => {
  await withServer({}, async (base) => {
    const first = await jsonFetch(base, '/me/loans/L1001/renew', renewOptions());
    assert.equal(first.response.status, 200);
    const second = await jsonFetch(base, '/me/loans/L1001/renew', renewOptions());
    assert.equal(second.response.status, 409);
    assert.equal(second.body.error.code, 'RENEWAL_CONFLICT');
    assert.equal(second.body.error.version, 2);

    const missing = await jsonFetch(base, '/me/loans/NOPE/renew', renewOptions());
    assert.equal(missing.response.status, 404);
    assert.equal(missing.body.error.code, 'LOAN_NOT_FOUND');
  });
});

test('GET /loans 提供借阅交互页，GET / 仍保留原结算入口', async () => {
  await withServer({}, async (base) => {
    const response = await fetch(base + '/loans');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const html = await response.text();
    assert.match(html, /我的借阅/);
    assert.match(html, /\/me\/loans/);
    assert.match(html, /刷新列表/);

    const checkout = await fetch(base + '/');
    assert.equal(checkout.status, 200);
    assert.match(await checkout.text(), /缺货/);
  });
});
