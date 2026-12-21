'use strict';

const { LoanStore } = require('./loanStore');
const {
  startOfBusinessDay,
  DEFAULT_TIME_ZONE_OFFSET_MINUTES,
} = require('./loanService');

function createDemoLoanStore(now = Date.now()) {
  const offset = DEFAULT_TIME_ZONE_OFFSET_MINUTES;
  const instant = now instanceof Date
    ? now.getTime()
    : typeof now === 'string' ? Date.parse(now) : now;
  const todayStart = startOfBusinessDay(instant, offset);
  const dueAt = (days) => new Date(
    todayStart + days * 86400000 + 23 * 3600000 + 59 * 60000
  ).toISOString();
  const borrowedAt = (days) => new Date(
    todayStart - days * 86400000 + 10 * 3600000
  ).toISOString();

  return new LoanStore({
    books: [
      { id: 'B1001', title: 'Node.js 服务设计', author: '技术编辑部' },
      { id: 'B1002', title: '图书馆的故事', author: '项目示例' },
      { id: 'B1003', title: '数据密集型应用', author: 'Martin Kleppmann' },
      { id: 'B1004', title: '代码整洁之道', author: 'Robert C. Martin' },
      { id: 'B1005', title: '重构', author: 'Martin Fowler' },
    ],
    loans: [
      {
        id: 'L1001', reader_id: 'R1001', book_id: 'B1001', copy_id: 'C1001',
        borrowed_at: borrowedAt(27), due_at: dueAt(3), returned_at: null,
        status: 'ACTIVE', renewal_count: 0, version: 1,
      },
      {
        id: 'L1002', reader_id: 'R1001', book_id: 'B1002', copy_id: 'C1002',
        borrowed_at: borrowedAt(30), due_at: dueAt(0), returned_at: null,
        status: 'ACTIVE', renewal_count: 0, version: 1,
      },
      {
        id: 'L1003', reader_id: 'R1001', book_id: 'B1003', copy_id: 'C1003',
        borrowed_at: borrowedAt(32), due_at: dueAt(-2), returned_at: null,
        status: 'ACTIVE', renewal_count: 0, version: 1,
      },
      {
        id: 'L1004', reader_id: 'R1001', book_id: 'B1004', copy_id: 'C1004',
        borrowed_at: borrowedAt(29), due_at: dueAt(1), returned_at: null,
        status: 'ACTIVE', renewal_count: 0, version: 1,
      },
      {
        id: 'L1005', reader_id: 'R1001', book_id: 'B1005', copy_id: 'C1005',
        borrowed_at: borrowedAt(26), due_at: dueAt(4), returned_at: null,
        status: 'ACTIVE', renewal_count: 0, version: 1,
      },
      {
        id: 'L1006', reader_id: 'R1001', book_id: 'B1001', copy_id: 'C1006',
        borrowed_at: borrowedAt(60), due_at: dueAt(-20),
        returned_at: borrowedAt(20), status: 'RETURNED',
        renewal_count: 0, version: 2,
      },
    ],
    reservations: [
      {
        id: 'RS2001', book_id: 'B1002', copy_id: null, reader_id: 'R2002',
        status: 'WAITING', created_at: borrowedAt(2), expires_at: null,
      },
      {
        id: 'RS2002', book_id: 'B1004', copy_id: null, reader_id: 'R1001',
        status: 'WAITING', created_at: borrowedAt(1), expires_at: null,
      },
      {
        id: 'RS2003', book_id: 'B1005', copy_id: null, reader_id: 'R2003',
        status: 'EXPIRED', created_at: borrowedAt(5), expires_at: borrowedAt(1),
      },
    ],
  });
}

module.exports = { createDemoLoanStore };
