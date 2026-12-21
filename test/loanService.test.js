'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { LoanStore } = require('../src/services/loanStore');
const { LoanService, LoanError } = require('../src/services/loanService');

const NOW = '2026-12-21T04:00:00.000Z'; // UTC+8：2026-12-21 中午
const DAY = 86400000;
const TODAY = Date.parse('2026-12-20T16:00:00.000Z'); // 2026-12-21 00:00 +08:00

function due(days) {
  return new Date(TODAY + days * DAY + 15 * 3600000).toISOString();
}

function loan(overrides = {}) {
  return {
    id: 'L1',
    reader_id: 'R1',
    book_id: 'B1',
    copy_id: 'C1',
    borrowed_at: due(-20),
    due_at: due(5),
    returned_at: null,
    status: 'ACTIVE',
    renewal_count: 0,
    version: 1,
    ...overrides,
  };
}

function reservation(overrides = {}) {
  return {
    id: 'RS1',
    book_id: 'B1',
    reader_id: 'R2',
    status: 'WAITING',
    created_at: NOW,
    expires_at: null,
    ...overrides,
  };
}

function setup({ loans = [loan()], reservations = [], ...options } = {}) {
  const store = new LoanStore({
    books: [
      { id: 'B1', title: '图书一', author: '作者一' },
      { id: 'B2', title: '图书二', author: '作者二' },
      { id: 'B3', title: '图书三', author: '作者三' },
      { id: 'B4', title: '图书四', author: '作者四' },
    ],
    loans,
    reservations,
  });
  const service = new LoanService({
    store,
    now: NOW,
    currentReaderId: 'R1',
    ...options,
  });
  return { store, service };
}

function expectLoanError(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof LoanError);
    assert.equal(error.code, code);
    return true;
  });
}

test('当前列表按到期时间升序，同时间按 ID 稳定排序，并排除已归还记录', () => {
  const { service } = setup({
    loans: [
      loan({ id: 'L_B', book_id: 'B2', due_at: due(2) }),
      loan({ id: 'L_OVERDUE', book_id: 'B3', due_at: due(-1) }),
      loan({ id: 'L_A', due_at: due(2) }),
      loan({ id: 'L_RETURNED', book_id: 'B4', due_at: due(-3), returned_at: NOW, status: 'RETURNED', version: 3 }),
    ],
  });

  const list = service.listLoans();
  assert.deepEqual(list.map((item) => item.id), ['L_OVERDUE', 'L_A', 'L_B']);
  assert.equal(list[1].title, '图书一');
  assert.equal(list[1].author, '作者一');
});

test('D-3 与 D0 提醒，D-4 不提醒，逾期显示逾期而非临期', () => {
  const { service } = setup({
    loans: [
      loan({ id: 'L4', book_id: 'B4', due_at: due(4) }),
      loan({ id: 'L3', book_id: 'B3', due_at: due(3) }),
      loan({ id: 'L0', book_id: 'B2', due_at: due(0) }),
      loan({ id: 'L_OVERDUE', due_at: due(-2) }),
    ],
  });

  const byId = Object.fromEntries(service.listLoans().map((item) => [item.id, item]));
  assert.equal(byId.L4.due_reminder, false);
  assert.equal(byId.L4.days_remaining, 4);
  assert.equal(byId.L3.due_reminder, true);
  assert.match(byId.L3.reminder_text, /3 天/);
  assert.equal(byId.L0.due_reminder, true);
  assert.match(byId.L0.reminder_text, /今天/);
  assert.equal(byId.L_OVERDUE.due_reminder, false);
  assert.equal(byId.L_OVERDUE.is_overdue, true);
  assert.match(byId.L_OVERDUE.reminder_text, /逾期 2 天/);
});

test('无有效预约时从原到期日顺延 30 天，并增加续借次数与版本', () => {
  const { service, store } = setup();
  const oldDue = due(5);
  const result = service.renewLoan('L1', 1);

  assert.equal(result.old_due_at, oldDue);
  assert.equal(result.new_due_at, new Date(Date.parse(oldDue) + 30 * DAY).toISOString());
  assert.equal(result.renewal_count, 1);
  assert.equal(result.version, 2);
  assert.match(result.message, /2027-01-25/);
  const saved = store.getLoan('L1');
  assert.equal(saved.due_at, result.new_due_at);
  assert.equal(saved.version, 2);
  assert.equal(saved.renewal_count, 1);
});

test('其他读者的 WAITING/READY 且未过期预约阻止续借，原数据不变', () => {
  for (const status of ['WAITING', 'READY']) {
    const { service, store } = setup({ reservations: [reservation({ status })] });
    const before = { ...store.getLoan('L1') };
    assert.throws(
      () => service.renewLoan('L1', 1),
      (error) => error.code === 'RESERVED_BY_OTHERS' &&
        error.status === 409 &&
        error.details.can_retry === false &&
        error.details.due_at === before.due_at
    );
    assert.deepEqual(store.getLoan('L1'), before);
  }
});

test('已取消、已完成、已过期及当前读者自己的预约不阻止续借', () => {
  const reservations = [
    reservation({ id: 'RS_CANCEL', status: 'CANCELLED' }),
    reservation({ id: 'RS_DONE', status: 'COMPLETED' }),
    reservation({ id: 'RS_EXPIRED', status: 'WAITING', expires_at: '2026-12-20T00:00:00.000Z' }),
    reservation({ id: 'RS_SELF', reader_id: 'R1' }),
  ];
  const { service } = setup({ reservations });
  const result = service.renewLoan('L1', 1);
  assert.equal(result.version, 2);
});

test('已归还、逾期、不存在及他人借阅均不能续借，他人与不存在统一未找到', () => {
  const returned = setup({ loans: [loan({ returned_at: NOW, status: 'RETURNED' })] });
  expectLoanError(() => returned.service.renewLoan('L1', 1), 'LOAN_NOT_ACTIVE');

  const overdue = setup({ loans: [loan({ due_at: due(-1) })] });
  expectLoanError(() => overdue.service.renewLoan('L1', 1), 'LOAN_OVERDUE');

  const other = setup({ loans: [loan({ reader_id: 'R2' })] });
  expectLoanError(() => other.service.renewLoan('L1', 1), 'LOAN_NOT_FOUND');
  expectLoanError(() => other.service.renewLoan('MISSING', 1), 'LOAN_NOT_FOUND');
});

test('两个携带相同版本的续借请求最多成功一次，不重复顺延', async () => {
  const { service, store } = setup();
  const first = Promise.resolve().then(() => service.renewLoan('L1', 1));
  const second = Promise.resolve().then(() => service.renewLoan('L1', 1));
  const results = await Promise.allSettled([first, second]);

  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  const rejected = results.find((item) => item.status === 'rejected');
  assert.equal(rejected.reason.code, 'RENEWAL_CONFLICT');
  assert.equal(rejected.reason.details.can_retry, true);
  const saved = store.getLoan('L1');
  assert.equal(saved.version, 2);
  assert.equal(saved.renewal_count, 1);
  assert.equal(saved.due_at, new Date(Date.parse(due(5)) + 30 * DAY).toISOString());
});
