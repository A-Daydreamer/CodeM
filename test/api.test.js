'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { ApiServer } = require('../src/api/server');

async function withServer(fn) {
  const server = new ApiServer({ port: 0 });
  const addr = await server.listen(0);
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(base);
  } finally {
    await server.close();
  }
}

async function jsonFetch(base, path, options) {
  const res = await fetch(base + path, options);
  const body = await res.json();
  return { res, body };
}

test('POST /checkout → GET /orders/:id → 履约 → 配送端视图 全链路', async () => {
  await withServer(async (base) => {
    // 1. 结算提交策略
    const { res: cr, body: order } = await jsonFetch(base, '/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          { product_id: 'P1001', quantity: 2, out_of_stock_policy: 'REFUND' },
          {
            product_id: 'P2001',
            quantity: 1,
            out_of_stock_policy: 'SUBSTITUTE',
            substitute_product_id: 'P2002',
            substitute_price: 49.9,
            price_confirmed: true,
          },
          { product_id: 'P3001', quantity: 1, out_of_stock_policy: 'WAIT_CONTACT' },
        ],
      }),
    });
    assert.equal(cr.status, 201);
    assert.equal(order.items[1].price_confirmed, true);
    assert.ok(order.stock_policy_snapshot.length === 3);

    // 2. 订单查询返回策略与快照
    const { res: or_, body: detail } = await jsonFetch(base, `/orders/${order.order_id}`);
    assert.equal(or_.status, 200);
    assert.equal(detail.items[0].out_of_stock_policy, 'REFUND');

    // 3. 价差未确认被拦截（后端双重拦截）：P2001(39.9) 替代 P2002(49.9) 更贵
    const { res: blocked, body: errBody } = await jsonFetch(base, '/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            product_id: 'P2001',
            quantity: 1,
            out_of_stock_policy: 'SUBSTITUTE',
            substitute_product_id: 'P2002',
            substitute_price: 49.9,
          },
        ],
      }),
    });
    assert.equal(blocked.status, 400);
    assert.equal(errBody.error.code, 'PRICE_CONFIRMATION_REQUIRED');

    // 4. 履约三分支
    const refundItem = detail.items[0].item_id;
    const subItem = detail.items[1].item_id;
    const waitItem = detail.items[2].item_id;

    const { body: r1 } = await jsonFetch(
      base,
      `/orders/${order.order_id}/items/${refundItem}/out-of-stock`,
      { method: 'POST' }
    );
    assert.equal(r1.resolved_status, 'REFUNDED');

    const { body: r2 } = await jsonFetch(
      base,
      `/orders/${order.order_id}/items/${subItem}/out-of-stock`,
      { method: 'POST' }
    );
    assert.equal(r2.resolved_status, 'SUBSTITUTED');
    assert.equal(r2.substitute_price, 49.9);

    const { body: r3 } = await jsonFetch(
      base,
      `/orders/${order.order_id}/items/${waitItem}/out-of-stock`,
      { method: 'POST' }
    );
    assert.equal(r3.resolved_status, 'CONTACTED');
    assert.ok(r3.contact_task_id);

    // 5. 配送端视图：逐商品策略、替代品与价差说明
    const { res: dv, body: delivery } = await jsonFetch(
      base,
      `/delivery/orders/${order.order_id}`
    );
    assert.equal(dv.status, 200);
    assert.equal(delivery.items[0].user_choice, 'REFUND');
    assert.equal(delivery.items[1].substitute_product_id, 'P2002');
    assert.equal(delivery.items[1].price_diff, 10);
    assert.match(delivery.items[1].price_diff_note, /已确认/);
    assert.equal(delivery.items[2].policy_resolved_status, 'CONTACTED');
  });
});

test('GET /products 返回目录与替代候选；GET / 返回结算页', async () => {
  await withServer(async (base) => {
    const { res, body } = await jsonFetch(base, '/products');
    assert.equal(res.status, 200);
    const veg = body.products.find((p) => p.id === 'P1001');
    assert.deepEqual(veg.substitute_candidates.map((c) => c.id), ['P1002']);

    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /缺货/);
  });
});

test('订单不存在返回 404', async () => {
  await withServer(async (base) => {
    const { res } = await jsonFetch(base, '/orders/NOPE');
    assert.equal(res.status, 404);
    const { res: res2 } = await jsonFetch(base, '/delivery/orders/NOPE');
    assert.equal(res2.status, 404);
  });
});
