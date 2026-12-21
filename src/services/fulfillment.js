'use strict';

const { POLICY_RESOLVED_STATUS, OUT_OF_STOCK_POLICY } = require('../models/constants');

/**
 * 履约服务：拣货发现缺货时按下单快照执行（技术方案 3.3）。
 * REFUND → 行级退款；SUBSTITUTE → 直接替换为指定替代品；WAIT_CONTACT → 生成客服回访任务。
 */
class FulfillmentService {
  constructor({ catalog, orderStore, taskStore }) {
    this.catalog = catalog;
    this.orderStore = orderStore;
    this.taskStore = taskStore; // 客服回访任务存储
  }

  /**
   * 处理 POST /orders/:id/items/:itemId/out-of-stock
   * 按快照策略执行，返回履约结果。行级操作，不改订单整体状态。
   */
  handleOutOfStock(orderId, itemId) {
    const order = this.orderStore.get(orderId);
    if (!order) {
      throw new FulfillmentError(`订单不存在 ${orderId}`, 'ORDER_NOT_FOUND');
    }
    const item = order.items.find((i) => i.itemId === itemId);
    if (!item) {
      throw new FulfillmentError(`订单行不存在 ${itemId}`, 'ITEM_NOT_FOUND');
    }
    if (item.policyResolvedStatus !== POLICY_RESOLVED_STATUS.PENDING) {
      throw new FulfillmentError(
        `订单行 ${itemId} 已处理（${item.policyResolvedStatus}）`,
        'ALREADY_RESOLVED'
      );
    }

    const result = { order_id: orderId, item_id: itemId, action: item.policy };

    switch (item.policy) {
      case OUT_OF_STOCK_POLICY.REFUND: {
        const product = this.catalog.get(item.productId);
        const refundAmount = Number((product.price * item.quantity).toFixed(2));
        item.policyResolvedStatus = POLICY_RESOLVED_STATUS.REFUNDED;
        result.resolved_status = POLICY_RESOLVED_STATUS.REFUNDED;
        result.refund_amount = refundAmount;
        break;
      }
      case OUT_OF_STOCK_POLICY.SUBSTITUTE: {
        const substitute = this.catalog.get(item.substituteProductId);
        if (!substitute || !substitute.onSale) {
          throw new FulfillmentError(
            `替代品 ${item.substituteProductId} 不可用，须转人工处理`,
            'SUBSTITUTE_UNAVAILABLE'
          );
        }
        // 按下单冻结价格替换，价格波动不影响已确认替换金额（3.4）
        item.policyResolvedStatus = POLICY_RESOLVED_STATUS.SUBSTITUTED;
        item.fulfilledSubstituteProductId = item.substituteProductId;
        item.fulfilledSubstitutePrice = item.substitutePrice;
        result.resolved_status = POLICY_RESOLVED_STATUS.SUBSTITUTED;
        result.substitute_product_id = item.substituteProductId;
        result.substitute_price = item.substitutePrice; // 冻结价格
        break;
      }
      case OUT_OF_STOCK_POLICY.WAIT_CONTACT:
      default: {
        const task = this.taskStore.createContactTask({
          order_id: orderId,
          item_id: itemId,
          product_id: item.productId,
        });
        item.policyResolvedStatus = POLICY_RESOLVED_STATUS.CONTACTED;
        result.resolved_status = POLICY_RESOLVED_STATUS.CONTACTED;
        result.contact_task_id = task.id;
        break;
      }
    }

    return result;
  }
}

class FulfillmentError extends Error {
  constructor(message, code = 'FULFILLMENT_ERROR') {
    super(message);
    this.name = 'FulfillmentError';
    this.code = code;
  }
}

module.exports = { FulfillmentService, FulfillmentError };
