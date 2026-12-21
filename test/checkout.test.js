'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Catalog } = require('../src/models/catalog');
const { OrderStore, ContactTaskStore } = require('../src/services/orderStore');
const { CheckoutService, CheckoutError } = require('../src/services/checkout');

function buildService() {
  const catalog = new Catalog();
  const orderStore = new OrderStore();
  const svc = new CheckoutService({ catalog, orderStore });
  return { catalog, orderStore, svc };
}

test('结算页策略提交：三种策略均可随单提交并冻结快照', () => {
  const { svc } = buildService();
  const order = svc.checkout({
    items: [
      { product_id: 'P1001', quantity: 2, out_of_stock_policy: 'REFUND' },
      { product_id: 'P1002', quantity: 1, out_of_stock_policy: 'WAIT_CONTACT' },
      { product_id: 'P1001', quantity: 1, out_of_stock_policy: 'SUBSTITUTE', substitute_product_id: 'P1002' },
    ],
  });
  assert.equal(order.items[0].policy, 'REFUND');
  assert.equal(order.items[1].policy, 'WAIT_CONTACT');
  assert.equal(order.items[2].policy, 'SUBSTITUTE');
  const snapshot = order.items.map((i) => i.toSnapshotJSON());
  assert.equal(snapshot[0].out_of_stock_policy, 'REFUND');
  assert.equal(snapshot[2].substitute_product_id, 'P1002');
  // 快照字段命名与数据模型一致
  assert.deepEqual(Object.keys(snapshot[0]).sort(), [
    'out_of_stock_policy',
    'policy_resolved_status',
    'price_confirmed',
    'product_id',
    'quantity',
    'substitute_product_id',
    'substitute_price',
  ].sort());
});

test('未显式选择策略时默认 WAIT_CONTACT', () => {
  const { svc } = buildService();
  const order = svc.checkout({ items: [{ product_id: 'P1001', quantity: 1 }] });
  assert.equal(order.items[0].policy, 'WAIT_CONTACT');
});

test('替代品价格高于原商品且未确认时，下单被后端拦截（双重拦截之二）', () => {
  const { svc } = buildService();
  // P1002(5.0) 替代 P1001(6.5)：替代品更贵（6.5 > 5.0）且未确认
  assert.throws(
    () =>
      svc.checkout({
        items: [
          {
            product_id: 'P1002',
            quantity: 1,
            out_of_stock_policy: 'SUBSTITUTE',
            substitute_product_id: 'P1001',
            substitute_price: 6.5,
          },
        ],
      }),
    (err) => err instanceof CheckoutError && err.code === 'PRICE_CONFIRMATION_REQUIRED'
  );
});

test('替代品价格高于原商品且已显式确认时允许提交', () => {
  const { svc } = buildService();
  const order = svc.checkout({
    items: [
      {
        product_id: 'P1002',
        quantity: 1,
        out_of_stock_policy: 'SUBSTITUTE',
        substitute_product_id: 'P1001',
        substitute_price: 6.5,
        price_confirmed: true,
      },
    ],
  });
  assert.equal(order.items[0].priceConfirmed, true);
});

test('替代品必须是同品类在售商品', () => {
  const { svc } = buildService();
  // 跨品类
  assert.throws(() =>
    svc.checkout({
      items: [
        {
          product_id: 'P1001',
          quantity: 1,
          out_of_stock_policy: 'SUBSTITUTE',
          substitute_product_id: 'P2001',
        },
      ],
    })
  );
  // 已下架同品类（P1003 下架）
  assert.throws(() =>
    svc.checkout({
      items: [
        {
          product_id: 'P1001',
          quantity: 1,
          out_of_stock_policy: 'SUBSTITUTE',
          substitute_product_id: 'P1003',
        },
      ],
    })
  );
});

test('SUBSTITUTE 缺少替代品或价格非法时拒绝', () => {
  const { svc } = buildService();
  assert.throws(() =>
    svc.checkout({
      items: [{ product_id: 'P1001', quantity: 1, out_of_stock_policy: 'SUBSTITUTE' }],
    })
  );
  assert.throws(() =>
    svc.checkout({
      items: [
        {
          product_id: 'P1001',
          quantity: 1,
          out_of_stock_policy: 'SUBSTITUTE',
          substitute_product_id: 'P1002',
          substitute_price: -1,
        },
      ],
    })
  );
});

test('空 items 或不存在的商品被拒绝', () => {
  const { svc } = buildService();
  assert.throws(() => svc.checkout({ items: [] }));
  assert.throws(() => svc.checkout({ items: [{ product_id: 'NOPE', quantity: 1 }] }));
});
