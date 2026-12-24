'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const { Catalog } = require('../models/catalog');
const { OrderStore, ContactTaskStore } = require('../services/orderStore');
const { CheckoutService, CheckoutError } = require('../services/checkout');
const { FulfillmentService, FulfillmentError } = require('../services/fulfillment');
const { WeatherService } = require('../services/weather');
const { renderWeatherPage } = require('../web/weatherPage');
const { LoanService, LoanError } = require('../services/loanService');
const { createDemoLoanStore } = require('../services/loanDemo');

/**
 * API 服务：结算 / 订单查询 / 配送端查询 / 缺货履约 / 借阅续借。
 * 路由：
 *   POST /checkout                          提交逐商品缺货策略结算
 *   GET  /orders/:id                        订单详情（含策略快照）
 *   GET  /delivery/orders/:id               配送端订单视图
 *   POST /orders/:id/items/:itemId/out-of-stock  拣货缺货按策略履约
 *   GET  /products                          商品目录（含替代候选）
 *   GET  /me/loans                          当前演示读者的未归还借阅
 *   POST /me/loans/:loanId/renew            续借并检查预约与版本
 *   GET  /loans                             借阅页
 *   GET  /weather                           杭州近 5 天天气页
 *   GET  /api/weather                       杭州近 5 天天气数据
 *   GET  /                                  结算页前端
 */
class ApiServer {
  constructor({
    catalog,
    orderStore,
    taskStore,
    loanStore,
    loanService,
    clock,
    now,
    currentReaderId,
    readerId,
    renewalDays,
    weatherService,
  port,
  } = {}) {
    this.catalog = catalog || new Catalog();
    this.orderStore = orderStore || new OrderStore();
    this.taskStore = taskStore || new ContactTaskStore();
    this.checkoutService = new CheckoutService({
      catalog: this.catalog,
      orderStore: this.orderStore,
    });
    this.fulfillmentService = new FulfillmentService({
      catalog: this.catalog,
      orderStore: this.orderStore,
      taskStore: this.taskStore,
    });
    this.loanService = loanService || new LoanService({
      store: loanStore || createDemoLoanStore(
        typeof now === 'string' || typeof now === 'number' ? now : Date.now()
      ),
      clock: clock || (typeof now === 'function' ? now : null),
      now: typeof now === 'string' || typeof now === 'number' ? now : undefined,
      currentReaderId,
      readerId,
      renewalDays,
    });
    this.weatherService = weatherService || new WeatherService();
    this.port = port ?? 3000;
    this.server = http.createServer((req, res) => this._dispatch(req, res));
  }

  listen(port) {
    const p = port ?? this.port;
    return new Promise((resolve) => {
      this.server.listen(p, () => resolve(this.server.address()));
    });
  }

  close() {
    return new Promise((resolve) => this.server.close(resolve));
  }

  async _dispatch(req, res) {
    try {
      await this._route(req, res);
    } catch (err) {
      this._sendError(res, err);
    }
  }

  async _route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const route = `${req.method} ${url.pathname}`;

    if (route === 'GET /') return this._serveHtml(res, 'checkout.html');
    if (route === 'GET /loans') return this._serveHtml(res, 'loans.html');

      if (route === 'GET /weather') {
        const weather = await this.weatherService.getFiveDayWeather({
          force: url.searchParams.get('refresh') === '1',
        });
        return this._sendHtml(res, renderWeatherPage(weather));
      }

      if (route === 'GET /api/weather') {
        const weather = await this.weatherService.getFiveDayWeather({
          force: url.searchParams.get('refresh') === '1',
        });
        return this._sendJson(res, 200, weather);
      }

    if (route === 'GET /me/loans') {
      const loans = this.loanService.listLoans();
      return this._sendJson(res, 200, { loans });
    }

    let m;
    if (
      req.method === 'POST' &&
      (m = url.pathname.match(/^\/me\/loans\/([^/]+)\/renew$/))
    ) {
      const body = await this._readBody(req);
      const expectedVersion = body.version === undefined
        ? body.expected_version
        : body.version;
      const result = this.loanService.renewLoan(m[1], expectedVersion);
      return this._sendJson(res, 200, result);
    }

    if (route === 'GET /products') {
      const products = this.catalog.list().map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        price: p.price,
        on_sale: p.onSale,
        substitute_candidates: this.catalog
          .substituteCandidates(p.id)
          .map((c) => ({ id: c.id, name: c.name, price: c.price })),
      }));
      return this._sendJson(res, 200, { products });
    }

    if (route === 'POST /checkout') {
      const body = await this._readBody(req);
      const order = this.checkoutService.checkout(body);
      return this._sendJson(res, 201, order.toJSON());
    }

    if ((m = url.pathname.match(/^\/orders\/([^/]+)$/)) && req.method === 'GET') {
      const order = this.orderStore.get(m[1]);
      if (!order) return this._sendError(res, new Error('order not found'), 404);
      return this._sendJson(res, 200, order.toJSON());
    }

    if ((m = url.pathname.match(/^\/delivery\/orders\/([^/]+)$/)) && req.method === 'GET') {
      const order = this.orderStore.get(m[1]);
      if (!order) return this._sendError(res, new Error('order not found'), 404);
      return this._sendJson(res, 200, order.toDeliveryJSON(this.catalog));
    }

    if (
      (m = url.pathname.match(
        /^\/orders\/([^/]+)\/items\/([^/]+)\/out-of-stock$/
      )) &&
      req.method === 'POST'
    ) {
      const result = this.fulfillmentService.handleOutOfStock(m[1], m[2]);
      return this._sendJson(res, 200, result);
    }

    return this._sendError(res, new Error(`no route: ${route}`), 404);
  }

  _serveHtml(res, filename) {
    const file = path.join(__dirname, '..', 'web', filename);
    fs.readFile(file, (err, data) => {
      if (err) return this._sendError(res, err, 500);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        Connection: 'close',
      });
      res.end(data);
    });
  }

  _sendHtml(res, html) {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      Connection: 'close',
    });
    res.end(html);
  }

  _readBody(req) {
    return new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 1e6) reject(new Error('body too large'));
      });
      req.on('end', () => {
        if (!raw) return resolve({});
        try {
          resolve(JSON.parse(raw));
        } catch (e) {
          reject(new Error('invalid JSON body'));
        }
      });
      req.on('error', reject);
    });
  }

  _sendJson(res, status, payload) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      Connection: 'close',
    });
    res.end(JSON.stringify(payload));
  }

  _sendError(res, err, status) {
    const isLoanError = err instanceof LoanError;
    const code = isLoanError
      ? err.code
      : err instanceof CheckoutError || err instanceof FulfillmentError
        ? err.code
        : err.message === 'order not found' || err.message === `no route: ${err.message}`
          ? 'NOT_FOUND'
          : 'INTERNAL_ERROR';
    const errorStatus = isLoanError ? err.status : (status || 400);
    const details = isLoanError ? err.details : {};
    res.writeHead(errorStatus, {
      'Content-Type': 'application/json; charset=utf-8',
      Connection: 'close',
    });
    res.end(JSON.stringify({
      ok: false,
      error: { code, message: err.message, ...details },
      ...details,
    }));
  }
}

module.exports = { ApiServer };

if (require.main === module) {
  const server = new ApiServer({ port: process.env.PORT || 3000 });
  server.listen().then((addr) => {
    console.log(`library and fresh-order server listening on :${addr.port}`);
  });
}
