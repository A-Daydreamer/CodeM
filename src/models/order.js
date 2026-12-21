'use strict';

const {
  OUT_OF_STOCK_POLICY,
  OUT_OF_STOCK_POLICIES,
  POLICY_RESOLVED_STATUS,
  POLICY_RESOLVED_STATUSES,
  DEFAULT_OUT_OF_STOCK_POLICY,
} = require('./constants');

/**
 * 订单行条目：携带缺货策略字段（技术方案 3.1）。
 * out_of_stock_policy / substitute_product_id / substitute_price /
 * price_confirmed / policy_resolved_status
 */
class OrderItem {
  constructor({ productId, quantity, policy }) {
    if (!productId) throw new Error('productId required');
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error(`item ${productId} invalid quantity: ${quantity}`);
    }
    this.productId = productId;
    this.quantity = quantity;
    this.policy = policy;
    this.substituteProductId = null;
    this.substitutePrice = null;
    this.priceConfirmed = false;
    this.policyResolvedStatus = POLICY_RESOLVED_STATUS.PENDING;
  }

  toSnapshotJSON() {
    return {
      product_id: this.productId,
      quantity: this.quantity,
      out_of_stock_policy: this.policy,
      substitute_product_id: this.substituteProductId,
      substitute_price: this.substitutePrice,
      price_confirmed: this.priceConfirmed,
      policy_resolved_status: this.policyResolvedStatus,
    };
  }
}

/**
 * 订单：stock_policy_snapshot 冻结下单时刻的策略快照（技术方案 3.1/3.4）。
 */
class Order {
  constructor({ id, items, totalPrice, createdAt }) {
    this.id = id;
    this.items = items; // OrderItem[]
    this.totalPrice = totalPrice;
    this.createdAt = createdAt;
  }

  findItem(itemId) {
    return this.items.find((i) => i.itemId === itemId || i.productId === itemId) || null;
  }

  /** 订单查询视图：逐商品策略与履约结果 */
  toJSON() {
    return {
      order_id: this.id,
      created_at: this.createdAt,
      total_price: this.totalPrice,
      status: 'CREATED',
      stock_policy_snapshot: this.items.map((i) => i.toSnapshotJSON()),
      items: this.items.map((i) => ({
        item_id: i.itemId,
        product_id: i.productId,
        quantity: i.quantity,
        unit_price: i.unitPrice,
        line_total: i.lineTotal,
        out_of_stock_policy: i.policy,
        substitute_product_id: i.substituteProductId,
        substitute_price: i.substitutePrice,
        price_confirmed: i.priceConfirmed,
        policy_resolved_status: i.policyResolvedStatus,
      })),
    };
  }

  /** 配送端视图：突出展示替代品及价差说明（技术方案 3.3） */
  toDeliveryJSON(catalog) {
    return {
      order_id: this.id,
      created_at: this.createdAt,
      total_price: this.totalPrice,
      items: this.items.map((i) => {
        const origin = catalog.get(i.productId);
        const substitute = i.substituteProductId
          ? catalog.get(i.substituteProductId)
          : null;
        const priceDiff =
          substitute && i.substitutePrice != null && origin
            ? Number((i.substitutePrice - origin.price).toFixed(2))
            : null;
        return {
          product_id: i.productId,
          product_name: origin ? origin.name : null,
          quantity: i.quantity,
          user_choice: i.policy, // 用户缺货选择，配送员直接可见
          substitute_product_id: i.substituteProductId,
          substitute_product_name: substitute ? substitute.name : null,
          substitute_price: i.substitutePrice,
          price_diff: priceDiff,
          price_diff_note:
            priceDiff != null && priceDiff > 0
              ? `替代品加价 ${priceDiff.toFixed(2)} 元，用户已确认`
              : priceDiff != null && priceDiff < 0
                ? `替代品便宜 ${Math.abs(priceDiff).toFixed(2)} 元`
                : null,
          policy_resolved_status: i.policyResolvedStatus,
          // 配送员提示：无需电话确认
          contact_required: i.policy === 'WAIT_CONTACT' && i.policyResolvedStatus !== 'CONTACTED',
        };
      }),
    };
  }
}

function isValidPolicy(value) {
  return OUT_OF_STOCK_POLICIES.includes(value);
}

function isValidResolvedStatus(value) {
  return POLICY_RESOLVED_STATUSES.includes(value);
}

module.exports = {
  OrderItem,
  Order,
  isValidPolicy,
  isValidResolvedStatus,
  DEFAULT_OUT_OF_STOCK_POLICY,
};
