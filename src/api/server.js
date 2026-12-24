'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const { Catalog } = require('../models/catalog');
const { OrderStore, ContactTaskStore } = require('../services/orderStore');
const { CheckoutService, CheckoutError } = require('../services/checkout');
const { FulfillmentService, FulfillmentError } = require('../services/fulfillment');
const { WeatherService, WeatherError } = require('../services/weather');

/**
 * API 服务：结算 / 订单查询 / 配送端查询 / 缺货履约（技术方案 3.3）。
 * 路由：
 *   POST /checkout                          提交逐商品缺货策略结算
 *   GET  /orders/:id                        订单详情（含策略快照）
 *   GET  /delivery/orders/:id               配送端订单视图
 *   POST /orders/:id/items/:itemId/out-of-stock  拣货缺货按策略履约
 *   GET  /products                          商品目录（含替代候选）
 *   GET  /weather                           杭州五日天气页
 *   GET  /api/weather/hangzhou              杭州天气数据
 *   GET  /                                  结算页前端
 */
class ApiServer {
  constructor({ catalog, orderStore, taskStore, weatherService, port } = {}) {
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
    this.weatherService = weatherService || new WeatherService();
    this.port = port === undefined ? 3000 : port;
    this.server = http.createServer((req, res) => this._dispatch(req, res));
  }

  listen(port) {
    const p = port === undefined ? this.port : port;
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

    if (route === 'GET /') return this._serveIndex(res);
    if (route === 'GET /weather') return this._serveWeather(res);
    if (route === 'GET /api/weather/hangzhou') {
      const weather = await this.weatherService.getWeather();
      res.setHeader('Cache-Control', 'public, max-age=900');
      return this._sendJson(res, 200, weather);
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

    let m;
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

  _serveIndex(res) {
    this._serveHtml(res, 'checkout.html');
  }

  _serveWeather(res) {
    this._serveHtml(res, 'weather.html');
  }

  _serveHtml(res, filename) {
    const file = path.join(__dirname, '..', 'web', filename);
    fs.readFile(file, (err, data) => {
      if (err) return this._sendError(res, err, 500);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      res.end(data);
    });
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
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  }

  _sendError(res, err, status) {
    const code =
      err instanceof CheckoutError || err instanceof FulfillmentError
        ? err.code
        : err instanceof WeatherError
          ? err.code
          : err.message === 'order not found'
            ? 'NOT_FOUND'
            : 'INTERNAL_ERROR';
    const responseStatus = status || (err instanceof WeatherError ? err.status : 400);
    res.writeHead(responseStatus, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: { code, message: err.message } }));
  }
}

module.exports = { ApiServer };

if (require.main === module) {
  const server = new ApiServer({ port: process.env.PORT || 3000 });
  server.listen().then((addr) => {
    console.log(`fresh-out-of-stock server listening on :${addr.port}`);
  });
}
