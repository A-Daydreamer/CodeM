'use strict';

const {
  LoanStatus,
  ReservationStatus,
  LOAN_ERROR_STATUS,
} = require('../models/book');
const { LoanStore } = require('./loanStore');

const DEFAULT_RENEWAL_DAYS = 30;
const DEFAULT_REMINDER_DAYS = 3;
const DEFAULT_TIME_ZONE_OFFSET_MINUTES = 8 * 60;
const DEFAULT_ACTIVE_RESERVATION_STATUSES = [
  ReservationStatus.WAITING,
  ReservationStatus.READY,
];

class LoanError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'LoanError';
    this.code = code;
    this.status = LOAN_ERROR_STATUS[code] || 400;
    this.details = details;
  }
}

function parseInstant(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  return Date.parse(value);
}

function startOfBusinessDay(instant, offsetMinutes) {
  const local = new Date(instant + offsetMinutes * 60 * 1000);
  return Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate()
  ) - offsetMinutes * 60 * 1000;
}

function toDateInput(instant, offsetMinutes) {
  return new Date(instant + offsetMinutes * 60 * 1000).toISOString().slice(0, 10);
}

class LoanService {
  constructor({
    store,
    loanStore,
    clock,
    now,
    currentReaderId = 'R1001',
    readerId,
    renewalDays = DEFAULT_RENEWAL_DAYS,
    reminderDays = DEFAULT_REMINDER_DAYS,
    allowOverdueRenewal = false,
    activeReservationStatuses = DEFAULT_ACTIVE_RESERVATION_STATUSES,
    timeZoneOffsetMinutes = DEFAULT_TIME_ZONE_OFFSET_MINUTES,
  } = {}) {
    this.store = store || loanStore || new LoanStore();
    this.clock = clock || (typeof now === 'function' ? now : null);
    this.fixedNow = typeof now === 'string' || typeof now === 'number'
      ? parseInstant(now)
      : null;
    this.currentReaderId = readerId || currentReaderId;
    this.renewalDays = renewalDays;
    this.reminderDays = reminderDays;
    this.allowOverdueRenewal = allowOverdueRenewal;
    this.activeReservationStatuses = new Set(activeReservationStatuses);
    this.timeZoneOffsetMinutes = timeZoneOffsetMinutes;
  }

  _now() {
    if (this.fixedNow !== null) return this.fixedNow;
    if (this.clock) {
      const value = this.clock();
      return value instanceof Date ? value.getTime() : parseInstant(value);
    }
    return Date.now();
  }

  _dayInfo(dueAt, now) {
    const todayStart = startOfBusinessDay(now, this.timeZoneOffsetMinutes);
    const dueDayStart = startOfBusinessDay(
      parseInstant(dueAt),
      this.timeZoneOffsetMinutes
    );
    const daysRemaining = Math.round((dueDayStart - todayStart) / 86400000);
    const isOverdue = daysRemaining < 0;
    const dueReminder = !isOverdue && daysRemaining <= this.reminderDays;
    let reminderText = '';
    if (isOverdue) {
      reminderText = `已逾期 ${Math.abs(daysRemaining)} 天`;
    } else if (daysRemaining === 0) {
      reminderText = '今天到期，请及时归还或续借';
    } else if (dueReminder) {
      reminderText = `还有 ${daysRemaining} 天到期`;
    }
    return {
      days_remaining: daysRemaining,
      is_overdue: isOverdue,
      due_reminder: dueReminder,
      reminder_text: reminderText,
    };
  }

  _hasReservationByOthers(loan, now) {
    return this.store.hasActiveReservationByOthers({
      bookId: loan.book_id,
      readerId: loan.reader_id,
      statuses: this.activeReservationStatuses,
      now,
    });
  }

  _canRenew(loan, dayInfo, now) {
    return loan.status === LoanStatus.ACTIVE &&
      !loan.returned_at &&
      (this.allowOverdueRenewal || !dayInfo.is_overdue) &&
      !this._hasReservationByOthers(loan, now);
  }

  _view(loan, now) {
    const book = this.store.getBook(loan.book_id) || {};
    const dayInfo = this._dayInfo(loan.due_at, now);
    return {
      id: loan.id,
      loan_id: loan.id,
      reader_id: loan.reader_id,
      book_id: loan.book_id,
      copy_id: loan.copy_id || null,
      title: book.title || loan.title || loan.book_title || loan.book_id,
      author: book.author || loan.author || '',
      borrowed_at: loan.borrowed_at,
      due_at: loan.due_at,
      due_date: toDateInput(parseInstant(loan.due_at), this.timeZoneOffsetMinutes),
      returned_at: loan.returned_at || null,
      status: loan.status,
      renewal_count: loan.renewal_count,
      version: loan.version,
      ...dayInfo,
      can_renew: this._canRenew(loan, dayInfo, now),
    };
  }

  listLoans(readerId = this.currentReaderId) {
    const now = this._now();
    return this.store
      .listActiveLoans(readerId)
      .map((loan) => this._view(loan, now))
      .sort((a, b) => {
        const timeDiff = parseInstant(a.due_at) - parseInstant(b.due_at);
        return timeDiff || a.id.localeCompare(b.id);
      });
  }

  list(readerId = this.currentReaderId) {
    return this.listLoans(readerId);
  }

  renewLoan(loanId, expectedVersion) {
    const now = this._now();
    const existing = this.store.getLoan(loanId);
    if (!existing || existing.reader_id !== this.currentReaderId) {
      throw new LoanError('LOAN_NOT_FOUND', '未找到该借阅记录');
    }

    const currentDay = this._dayInfo(existing.due_at, now);
    if (existing.status !== LoanStatus.ACTIVE || existing.returned_at) {
      throw this._loanError('LOAN_NOT_ACTIVE', '该借阅已归还，不能续借', existing);
    }
    if (currentDay.isOverdue && !this.allowOverdueRenewal) {
      throw this._loanError('LOAN_OVERDUE', '借阅已逾期，暂不能在线续借', existing);
    }
    if (this._hasReservationByOthers(existing, now)) {
      throw this._loanError(
        'RESERVED_BY_OTHERS',
        '该书已有其他读者预约，暂不能续借',
        existing,
        { can_retry: false }
      );
    }

    const result = this.store.updateLoanIfVersion(loanId, expectedVersion, (loan) => {
      if (loan.reader_id !== this.currentReaderId) {
        return { ok: false, reason: 'NOT_FOUND' };
      }
      const dayInfo = this._dayInfo(loan.due_at, now);
      if (loan.status !== LoanStatus.ACTIVE || loan.returned_at) {
        return { ok: false, reason: 'NOT_ACTIVE' };
      }
      if (dayInfo.is_overdue && !this.allowOverdueRenewal) {
        return { ok: false, reason: 'OVERDUE' };
      }
      // 必须在同一同步临界区内基于最新借阅重新检查预约。
      if (this._hasReservationByOthers(loan, now)) {
        return { ok: false, reason: 'RESERVED_BY_OTHERS' };
      }
      const oldDueAt = loan.due_at;
      const newDueAt = new Date(
        parseInstant(oldDueAt) + this.renewalDays * 86400000
      ).toISOString();
      return {
        ok: true,
        due_at: newDueAt,
        renewal_count: loan.renewal_count + 1,
        updated_at: new Date(now).toISOString(),
        old_due_at: oldDueAt,
      };
    });

    if (!result.ok) {
      const loan = result.loan || existing;
      if (result.reason === 'NOT_FOUND') {
        throw new LoanError('LOAN_NOT_FOUND', '未找到该借阅记录');
      }
      if (result.reason === 'INVALID_VERSION') {
        throw this._loanError('INVALID_VERSION', '借阅版本无效', loan);
      }
      if (result.reason === 'VERSION_CONFLICT') {
        throw this._loanError(
          'RENEWAL_CONFLICT',
          '借阅已发生变化，请刷新后重试',
          loan,
          { can_retry: true }
        );
      }
      if (result.reason === 'RESERVED_BY_OTHERS') {
        throw this._loanError(
          'RESERVED_BY_OTHERS',
          '该书已有其他读者预约，暂不能续借',
          loan,
          { can_retry: false }
        );
      }
      if (result.reason === 'OVERDUE') {
        throw this._loanError('LOAN_OVERDUE', '借阅已逾期，暂不能在线续借', loan);
      }
      throw this._loanError('LOAN_NOT_ACTIVE', '该借阅已归还，不能续借', loan);
    }

    const loan = result.loan;
    const dueDate = toDateInput(parseInstant(loan.due_at), this.timeZoneOffsetMinutes);
    return {
      loan_id: loan.id,
      old_due_at: existing.due_at,
      new_due_at: loan.due_at,
      due_at: loan.due_at,
      due_date: dueDate,
      renewal_count: loan.renewal_count,
      version: loan.version,
      loan: this._view(loan, now),
      message: `续借成功，新的归还日期为 ${dueDate}`,
    };
  }

  renew(loanId, expectedVersion) {
    return this.renewLoan(loanId, expectedVersion);
  }

  _loanError(code, message, loan, extra = {}) {
    return new LoanError(code, message, {
      loan_id: loan.id,
      due_at: loan.due_at,
      renewal_count: loan.renewal_count,
      version: loan.version,
      ...extra,
    });
  }
}

module.exports = {
  LoanService,
  LoanError,
  DEFAULT_RENEWAL_DAYS,
  DEFAULT_TIME_ZONE_OFFSET_MINUTES,
  startOfBusinessDay,
};
