'use strict';

const LoanStatus = Object.freeze({
  ACTIVE: 'ACTIVE',
  RETURNED: 'RETURNED',
});

const ReservationStatus = Object.freeze({
  WAITING: 'WAITING',
  READY: 'READY',
  CANCELLED: 'CANCELLED',
  COMPLETED: 'COMPLETED',
  EXPIRED: 'EXPIRED',
});

const LOAN_ERROR_STATUS = Object.freeze({
  LOAN_NOT_FOUND: 404,
  LOAN_NOT_ACTIVE: 409,
  LOAN_OVERDUE: 409,
  RESERVED_BY_OTHERS: 409,
  RENEWAL_CONFLICT: 409,
  INVALID_VERSION: 400,
});

module.exports = { LoanStatus, ReservationStatus, LOAN_ERROR_STATUS };
