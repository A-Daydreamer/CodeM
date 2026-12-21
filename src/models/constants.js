'use strict';

/**
 * 领域常量：缺货策略与履约状态（对应技术方案 3.1 数据模型）。
 */

// 下单时用户按商品选择的缺货策略
const OUT_OF_STOCK_POLICY = Object.freeze({
  REFUND: 'REFUND', // 缺货时该行退款
  SUBSTITUTE: 'SUBSTITUTE', // 缺货时替换为指定替代品
  WAIT_CONTACT: 'WAIT_CONTACT', // 缺货时等待联系（默认）
});

const OUT_OF_STOCK_POLICIES = Object.freeze(
  Object.values(OUT_OF_STOCK_POLICY)
);

// 行级履约结果状态
const POLICY_RESOLVED_STATUS = Object.freeze({
  PENDING: 'PENDING', // 未触发缺货处理
  REFUNDED: 'REFUNDED', // 已退款
  SUBSTITUTED: 'SUBSTITUTED', // 已替换为替代品
  CONTACTED: 'CONTACTED', // 已生成回访并联系
});

const POLICY_RESOLVED_STATUSES = Object.freeze(
  Object.values(POLICY_RESOLVED_STATUS)
);

// 默认策略：未显式选择时按等待联系处理
const DEFAULT_OUT_OF_STOCK_POLICY = OUT_OF_STOCK_POLICY.WAIT_CONTACT;

module.exports = {
  OUT_OF_STOCK_POLICY,
  OUT_OF_STOCK_POLICIES,
  POLICY_RESOLVED_STATUS,
  POLICY_RESOLVED_STATUSES,
  DEFAULT_OUT_OF_STOCK_POLICY,
};
