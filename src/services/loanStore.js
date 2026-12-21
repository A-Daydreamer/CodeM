'use strict';

const { LoanStatus } = require('../models/book');

/** 借阅与预约的内存存储；生产实现需将预约检查和借阅更新放入同一事务。 */
class LoanStore {
  constructor({ books = [], loans = [], reservations = [] } = {}) {
    this.books = new Map();
    this.loans = new Map();
    this.reservations = new Map();
    for (const book of books) {
      this.books.set(book.id, { ...book });
    }
    for (const loan of loans) {
      this.loans.set(loan.id, {
        returned_at: null,
        status: LoanStatus.ACTIVE,
        renewal_count: 0,
        version: 1,
        ...loan,
      });
    }
    for (const reservation of reservations) {
      this.reservations.set(reservation.id, { ...reservation });
    }
  }

  getBook(bookId) {
    return this.books.get(bookId) || null;
  }

  getLoan(loanId) {
    return this.loans.get(loanId) || null;
  }

  listActiveLoans(readerId) {
    return [...this.loans.values()]
      .filter((loan) => loan.reader_id === readerId && !loan.returned_at)
      .filter((loan) => loan.status !== LoanStatus.RETURNED);
  }

  hasActiveReservationByOthers({ bookId, readerId, statuses, now }) {
    return [...this.reservations.values()].some((reservation) => {
      if (reservation.book_id !== bookId || reservation.reader_id === readerId) {
        return false;
      }
      if (!statuses.has(reservation.status)) return false;
      return !reservation.expires_at || Date.parse(reservation.expires_at) > now;
    });
  }

  /** 同步 compare-and-swap：Node 单线程内完成校验后不会被另一续借请求穿插。 */
  updateLoanIfVersion(loanId, expectedVersion, update) {
    const current = this.loans.get(loanId);
    if (!current) return { ok: false, reason: 'NOT_FOUND' };
    if (expectedVersion !== undefined && expectedVersion !== null) {
      const parsed = Number(expectedVersion);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return { ok: false, reason: 'INVALID_VERSION', loan: { ...current } };
      }
      if (parsed !== current.version) {
        return { ok: false, reason: 'VERSION_CONFLICT', loan: { ...current } };
      }
    }

    const next = update(current);
    if (!next || next.ok === false) {
      return { ...next, loan: { ...current } };
    }
    const { ok, old_due_at, ...changes } = next;
    const saved = { ...current, ...changes, version: current.version + 1 };
    this.loans.set(loanId, saved);
    return { ok: true, loan: { ...saved } };
  }
}

module.exports = { LoanStore };
