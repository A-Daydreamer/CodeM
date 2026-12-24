# 生鲜缺货替换

对应飞书项目 story 7414562009「生鲜缺货替换」（空间 `671b44a85be88dbd2e0b67e1`）：用户购买生鲜商品时可提前决定缺货后的处理方式，配送员在订单中直接查看用户选择，无需重复致电确认。

## 核心能力

- **按商品粒度的缺货策略**：结算页每个生鲜商品行可选择 `REFUND`（退款）/ `SUBSTITUTE`（接受指定替代品）/ `WAIT_CONTACT`（等待联系），未选择时默认 `WAIT_CONTACT`。
- **替代品加价须显式确认**：替代品价格高于原商品时，前端弹出价差确认框、后端校验 `price_confirmed`，形成前后端双重拦截。
- **策略快照冻结**：订单携带 `stock_policy_snapshot`，替代品价格以下单时刻冻结，后续价格波动不影响已确认替换金额。
- **履约分支**：拣货缺货时按快照执行——`REFUND` 行级退款、`SUBSTITUTE` 直接替换、`WAIT_CONTACT` 生成客服回访任务；行级 `policy_resolved_status` 表达进度。
- **配送端视图**：`GET /delivery/orders/:id` 返回逐商品用户选择、替代品与价差说明，配送员无需电话确认。

## 运行

```bash
npm install   # 无第三方依赖，可跳过
npm start     # 启动服务，默认 http://localhost:3000
```

打开 `http://localhost:3000/` 即为结算页：逐商品选择缺货策略、指定替代品（限同品类在售商品）、价差二次确认、提交订单、模拟缺货履约并查看配送员视图。

杭州天气页位于 `http://localhost:3000/weather`，展示当前天气、近 5 天（含今日）与未来 5 天预报。天气数据由服务端代理 Open-Meteo 免密钥接口，缓存 15 分钟；历史日期可能包含模式分析或预报值，不替代气象预警。

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/checkout` | 提交逐商品缺货策略，生成订单并冻结策略快照 |
| GET | `/orders/:id` | 订单详情（含策略与履约结果） |
| GET | `/delivery/orders/:id` | 配送端订单视图（用户选择、替代品、价差说明） |
| POST | `/orders/:id/items/:itemId/out-of-stock` | 拣货缺货按快照策略履约（退款/替换/回访） |
| GET | `/products` | 商品目录与替代品候选列表 |
| GET | `/weather` | 杭州天气响应式页面 |
| GET | `/api/weather/hangzhou` | 当前天气及逐日天气数据（服务端缓存 15 分钟） |

## 测试

```bash
npm test
```

覆盖：策略提交校验、价差确认前后端双重拦截、快照与价格冻结、履约三分支（退款/替换/回访）、API 全链路。

## 实现说明

数据层（`src/models`：商品目录、订单/订单条目模型与常量）、服务层（`src/services`：结算校验、履约执行、订单与回访任务存储）、API 层（`src/api/server.js`）、前端结算页（`src/web/checkout.html`）均为零依赖 Node.js 实现（`node >= 18`），便于后续按实际技术栈迁移。
