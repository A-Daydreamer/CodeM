'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Catalog } = require('../src/models/catalog');
const { OrderStore, ContactTaskStore } = require('../src/services/orderStore');
const { CheckoutService } = require('../src/services/checkout');
const { FulfillmentService, FulfillmentError } = require('../src/services/fulfillment');
const { POLICY_RESOLVED_STATUS } = require('../src/models/constants');

function build() {
  const catalog = new Catalog();
  const orderStore = new OrderStore();
  const taskStore = new ContactTaskStore();
  const checkout = new CheckoutService({ catalog, orderStore });
  const fulfillment = new FulfillmentService({ catalog, orderStore, taskStore });
  return { catalog, orderStore, taskStore, checkout, fulfillment };
}

test('REFUND：拣货缺货触发该行项退款', () => {
  const { checkout, fulfillment } = build();
  const order = checkout.checkout({
    items: [{ product_id: 'P1001', quantity: 2, out_of_stock_policy: 'REFUND' }],
  });
  const result = fulfillment.handleOutOfStock(order.id, order.items[0].itemId);
  assert.equal(result.resolved_status, POLICY_RESOLVED_STATUS.REFUNDED);
  assert.equal(result.refund_amount, 13.0); // 6.5 × 2
  assert.equal(order.items[0].policyResolvedStatus, POLICY_RESOLVED_STATUS.REFUNDED);
});

test('SUBSTITUTE：直接替换为指定替代品，使用下单冻结价格', () => {
  const { checkout, fulfillment, catalog } = build();
  const order = checkout.checkout({
    items: [
      {
        product_id: 'P1001',
        quantity: 1,
        out_of_stock_policy: 'SUBSTITUTE',
        substitute_product_id: 'P1002',
        substitute_price: 5.0,
        price_confirmed: true,
      },
    ],
  });
  const result = fulfillment.handleOutOfStock(order.id, order.items[0].itemId);
  assert.equal(result.resolved_status, POLICY_RESOLVED_STATUS.SUBSTITUTED);
  assert.equal(result.substitute_product_id, 'P1002');
  assert.equal(result.substitute_price, 5.0); // 快照价格，非目录现价

  // 价格冻结：目录价格变动不影响已确认替换金额
  catalog.get('P1002').price = 99;
  assert.equal(order.items[0].substitutePrice, 5.0);
});

test('WAIT_CONTACT：缺货时生成客服回访任务', () => {
  const { checkout, fulfillment, taskStore } = build();
  const order = checkout.checkout({
    items: [{ product_id: 'P1001', quantity: 1, out_of_stock_policy: 'WAIT_CONTACT' }],
  });
  const result = fulfillment.handleOutOfStock(order.id, order.items[0].itemId);
  assert.equal(result.resolved_status, POLICY_RESOLVED_STATUS.CONTACTED);
  assert.ok(result.contact_task_id);
  const task = taskStore.get(result.contact_task_id);
  assert.equal(task.type, 'CUSTOMER_CALLBACK');
  assert.equal(task.order_id, order.id);
});

test('同一订单行不可重复履约', () => {
  const { checkout, fulfillment } = build();
  const order = checkout.checkout({
    items: [{ product_id: 'P1001', quantity: 1, out_of_stock_policy: 'REFUND' }],
  });
  fulfillment.handleOutOfStock(order.id, order.items[0].itemId);
  assert.throws(
    () => fulfillment.handleOutOfStock(order.id, order.items[0].itemId),
    (err) => err instanceof FulfillmentError && err.code === 'ALREADY_RESOLVED'
  );
});

test('订单或订单行不存在时报错', () => {
  const { checkout, fulfillment } = build();
  const order = checkout.checkout({
    items: [{ product_id: 'P1001', quantity: 1 }],
  });
  assert.throws(
    () => fulfillment.handleOutOfStock('NOPE', 'x'),
    (err) => err.code === 'ORDER_NOT_FOUND'
  );
  assert.throws(
    () => fulfillment.handleOutOfStock(order.id, 'no-such-item'),
    (err) => err.code === 'ITEM_NOT_FOUND'
  );
});
