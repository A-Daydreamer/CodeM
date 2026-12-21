'use strict';

/**
 * 订单存储与回访任务存储（内存数据层实现，接口与持久化存储对齐）。
 */
class OrderStore {
  constructor() {
    this._orders = new Map();
  }

  save(order) {
    this._orders.set(order.id, order);
    return order;
  }

  get(id) {
    return this._orders.get(id) || null;
  }

  list() {
    return [...this._orders.values()];
  }
}

class ContactTaskStore {
  constructor() {
    this._tasks = new Map();
    this._seq = 0;
  }

  createContactTask({ order_id, item_id, product_id }) {
    const task = {
      id: `CT${++this._seq}`,
      type: 'CUSTOMER_CALLBACK',
      order_id,
      item_id,
      product_id,
      status: 'OPEN',
      created_at: new Date().toISOString(),
    };
    this._tasks.set(task.id, task);
    return task;
  }

  get(id) {
    return this._tasks.get(id) || null;
  }

  list() {
    return [...this._tasks.values()];
  }
}

module.exports = { OrderStore, ContactTaskStore };
