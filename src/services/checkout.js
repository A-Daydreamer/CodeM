'use strict';

const { OrderItem, Order } = require('../models/order');
const { OUT_OF_STOCK_POLICY } = require('../models/constants');

/**
 * 结算服务：校验逐商品缺货策略并创建订单（技术方案 3.2/3.3）。
 * 前后端双重拦截：替代品价格高于原商品时 price_confirmed 必须为 true。
 */
class CheckoutService {
  constructor({ catalog, orderStore, idGenerator }) {
    this.catalog = catalog;
    this.orderStore = orderStore;
    this._idGenerator =
      idGenerator || (() => `ORD${Date.now()}${Math.floor(Math.random() * 1000)}`);
  }

  /**
   * 校验单个条目策略，返回规范化后的 OrderItem（未含价格信息）。
   * @throws CheckoutError 校验失败
   */
  _validateItem(rawItem, index) {
    const productId = rawItem.product_id;
    const product = this.catalog.get(productId);
    if (!product) {
      throw new CheckoutError(`条目 ${index + 1}：商品不存在 ${productId}`);
    }
    if (!product.onSale) {
      throw new CheckoutError(`条目 ${index + 1}：商品 ${productId} 已下架`);
    }

    const rawPolicy =
      rawItem.out_of_stock_policy === undefined || rawItem.out_of_stock_policy === null
        ? undefined
        : rawItem.out_of_stock_policy;

    const item = new OrderItem({
      productId,
      quantity: rawItem.quantity,
      policy: rawPolicy === undefined ? 'WAIT_CONTACT' : rawPolicy,
    });

    if (item.policy === OUT_OF_STOCK_POLICY.SUBSTITUTE) {
      const subId = rawItem.substitute_product_id;
      if (!subId) {
        throw new CheckoutError(`条目 ${index + 1}：SUBSTITUTE 策略必须指定替代品`);
      }
      const substitute = this.catalog.get(subId);
      if (!substitute) {
        throw new CheckoutError(`条目 ${index + 1}：替代品不存在 ${subId}`);
      }
      if (!this.catalog.isEligibleSubstitute(productId, subId)) {
        throw new CheckoutError(
          `条目 ${index + 1}：替代品 ${subId} 须为同品类在售商品`
        );
      }
      const substitutePrice =
        rawItem.substitute_price === undefined
          ? substitute.price
          : Number(rawItem.substitute_price);
      if (
        typeof substitutePrice !== 'number' ||
        !Number.isFinite(substitutePrice) ||
        substitutePrice < 0
      ) {
        throw new CheckoutError(`条目 ${index + 1}：替代品价格非法`);
      }

      item.substituteProductId = subId;
      item.substitutePrice = Number(substitutePrice.toFixed(2));

      // 核心拦截：替代品价格高于原商品时必须已显式确认
      if (substitutePrice > product.price && rawItem.price_confirmed !== true) {
        throw new CheckoutError(
          `条目 ${index + 1}：替代品价格 ${substitutePrice} 高于原价 ${product.price}，须用户确认价差后方可提交`,
          'PRICE_CONFIRMATION_REQUIRED'
        );
      }
      item.priceConfirmed = rawItem.price_confirmed === true;
    } else {
      item.priceConfirmed = false;
    }

    return item;
  }

  /**
   * 处理 POST /checkout：
   * 校验策略 → 计算行价 → 冻结快照 → 落库。
   */
  checkout({ items }) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new CheckoutError('items 不能为空');
    }

    const orderItems = items.map((raw, i) => this._validateItem(raw, i));

    let totalPrice = 0;
    orderItems.forEach((item) => {
      const product = this.catalog.get(item.productId);
      item.itemId = `item_${item.productId}_${Math.random().toString(36).slice(2, 8)}`;
      item.unitPrice = product.price;
      item.lineTotal = Number((product.price * item.quantity).toFixed(2));
      totalPrice += item.lineTotal;
    });

    const order = new Order({
      id: this._idGenerator(),
      items: orderItems,
      totalPrice: Number(totalPrice.toFixed(2)),
      createdAt: new Date().toISOString(),
    });

    // 快照随订单同事务落库（内存实现中同一次写入完成冻结）
    this.orderStore.save(order);
    return order;
  }
}

class CheckoutError extends Error {
  constructor(message, code = 'INVALID_CHECKOUT') {
    super(message);
    this.name = 'CheckoutError';
    this.code = code;
  }
}

module.exports = { CheckoutService, CheckoutError };
