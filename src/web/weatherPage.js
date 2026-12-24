'use strict';

const { formatNumber } = require('../services/weather');

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDate(date) {
  const [year, month, day] = date.split('-').map(Number);
  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][
    new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  ];
  return `${month}月${day}日 · ${weekday}`;
}

function formatUpdatedAt(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${value}（快照日期）`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function renderDayRows(days) {
  return days
    .map(
      (day) => `
          <tr>
            <td class="date-cell">${escapeHtml(formatDate(day.date))}</td>
            <td>${escapeHtml(day.condition)}</td>
            <td class="number">${formatNumber(day.temp_high ?? day.temp_max)}℃</td>
            <td class="number">${formatNumber(day.temp_low ?? day.temp_min)}℃</td>
            <td class="number">${formatNumber(day.precipitation)} mm</td>
            <td class="number">${
              day.precipitation_probability == null
                ? '—'
                : `${day.precipitation_probability}%`
            }</td>
            <td class="number">${formatNumber(day.wind_speed_max)} km/h</td>
          </tr>`
    )
    .join('');
}

function renderWeatherPage(weather) {
  const advice = weather.advice
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join('');
  const notice = weather.notice
    ? `<div class="notice" role="status">${escapeHtml(weather.notice)}</div>`
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>杭州近 5 天天气</title>
  <style>
    :root {
      --text-title: #1f2329;
      --text-caption: #646a73;
      --text-placeholder: #8f959e;
      --primary: #1456f0;
      --primary-hover: #336df4;
      --primary-pressed: #0442d2;
      --border: #dee0e3;
      --component-border: #d0d3d6;
      --divider: #1f232926;
      --surface: #ffffff;
      --subtle: #f9f9f9;
      --warning: #ff811a;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--surface);
      color: var(--text-title);
      font-family: LarkCircular, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      font-size: 14px;
      line-height: 22px;
    }
    button, a { font: inherit; }
    .page {
      width: 100%;
      padding: 40px;
    }
    .page-header { margin-bottom: 40px; }
    .eyebrow {
      margin-bottom: 8px;
      color: var(--text-caption);
      font-size: 12px;
      line-height: 20px;
    }
    .title-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 24px;
    }
    h1 {
      margin: 0;
      font-size: 30px;
      font-weight: 600;
      line-height: 46px;
    }
    .subtitle {
      margin: 8px 0 0;
      color: var(--text-caption);
    }
    .refresh-button {
      min-height: 36px;
      padding: 6px 16px;
      border: 1px solid var(--component-border);
      border-radius: 6px;
      background: var(--surface);
      color: var(--text-title);
      cursor: pointer;
      white-space: nowrap;
    }
    .refresh-button:hover { background: var(--subtle); }
    .refresh-button:active { background: #f2f3f5; }
    .refresh-button:focus-visible, .source-link:focus-visible {
      outline: 2px solid var(--primary);
      outline-offset: 2px;
    }
    .notice {
      margin: -16px 0 40px;
      padding: 12px 16px;
      border-left: 3px solid var(--warning);
      background: var(--subtle);
      color: var(--text-caption);
    }
    .overview {
      display: grid;
      grid-template-columns: minmax(0, 1.2fr) minmax(320px, 1fr);
      border: 0.5px solid var(--border);
      border-radius: 8px;
    }
    .overview-main, .overview-advice { padding: 24px; }
    .overview-advice { border-left: 0.5px solid var(--divider); }
    h2 {
      margin: 0;
      font-size: 16px;
      font-weight: 500;
      line-height: 24px;
    }
    .summary {
      max-width: 640px;
      margin: 16px 0 0;
      font-size: 20px;
      font-weight: 500;
      line-height: 30px;
    }
    .updated-at {
      margin: 12px 0 0;
      color: var(--text-placeholder);
      font-size: 12px;
      line-height: 20px;
    }
    .advice-list {
      margin: 16px 0 0;
      padding-left: 20px;
      color: var(--text-caption);
    }
    .advice-list li + li { margin-top: 8px; }
    .daily-section { margin-top: 40px; }
    .section-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 16px;
    }
    .section-description {
      margin: 0;
      color: var(--text-caption);
      font-size: 12px;
    }
    .table-scroll {
      overflow-x: auto;
      border: 0.5px solid var(--border);
      border-radius: 8px;
    }
    table {
      width: 100%;
      min-width: 840px;
      border-collapse: collapse;
      text-align: left;
      white-space: nowrap;
    }
    th, td {
      height: 52px;
      padding: 12px 24px;
      border-bottom: 0.5px solid var(--divider);
    }
    th {
      background: var(--subtle);
      color: var(--text-caption);
      font-size: 12px;
      font-weight: 500;
      line-height: 20px;
    }
    td { font-weight: 400; }
    tbody tr:last-child td { border-bottom: 0; }
    tbody tr:hover { background: #1f23290d; }
    .number { font-variant-numeric: tabular-nums; }
    .source {
      margin-top: 24px;
      color: var(--text-placeholder);
      font-size: 12px;
      line-height: 20px;
    }
    .source-link {
      color: var(--primary);
      text-decoration: none;
    }
    .source-link:hover { color: var(--primary-hover); text-decoration: underline; }
    @media (max-width: 1023px) {
      .page { padding: 24px; }
      .overview { grid-template-columns: 1fr; }
      .overview-advice { border-left: 0; border-top: 0.5px solid var(--divider); }
    }
    @media (max-width: 599px) {
      .page { padding: 16px; }
      .page-header { margin-bottom: 24px; }
      .title-row { align-items: flex-start; gap: 16px; }
      h1 { font-size: 24px; line-height: 36px; }
      .subtitle { margin-top: 4px; }
      .refresh-button { padding: 6px 12px; }
      .overview-main, .overview-advice { padding: 16px; }
      .summary { font-size: 18px; line-height: 28px; }
      .daily-section { margin-top: 32px; }
      .section-header { align-items: flex-start; flex-direction: column; gap: 4px; }
      th, td { padding: 12px 16px; }
      .notice { margin-bottom: 24px; }
    }
  </style>
</head>
<body>
  <main class="page">
    <header class="page-header">
      <div class="eyebrow">城市天气</div>
      <div class="title-row">
        <h1>杭州近 5 天天气</h1>
        <form method="get" action="/weather">
          <input type="hidden" name="refresh" value="1">
          <button class="refresh-button" type="submit">刷新数据</button>
        </form>
      </div>
      <p class="subtitle">${escapeHtml(weather.range.start)} 至 ${escapeHtml(
        weather.range.end
      )} · 每日天气、温度、降水与风速</p>
    </header>

    ${notice}

    <section class="overview" aria-label="五日天气概览">
      <div class="overview-main">
        <h2>天气概览</h2>
        <p class="summary">${escapeHtml(weather.summary)}</p>
        <p class="updated-at">数据更新：${escapeHtml(
          formatUpdatedAt(weather.queried_at)
        )}</p>
      </div>
      <div class="overview-advice">
        <h2>出行提示</h2>
        <ul class="advice-list">${advice}</ul>
      </div>
    </section>

    <section class="daily-section" aria-labelledby="daily-title">
      <div class="section-header">
        <h2 id="daily-title">逐日天气</h2>
        <p class="section-description">近 5 天包含截至查询日的过去 4 天与今天</p>
      </div>
      <div class="table-scroll" tabindex="0" aria-label="逐日天气表格，可横向滚动">
        <table>
          <thead>
            <tr>
              <th scope="col">日期</th>
              <th scope="col">天气</th>
              <th scope="col">最高温</th>
              <th scope="col">最低温</th>
              <th scope="col">降水量</th>
              <th scope="col">降水概率</th>
              <th scope="col">最大风速</th>
            </tr>
          </thead>
          <tbody>${renderDayRows(weather.days)}</tbody>
        </table>
      </div>
    </section>

    <footer class="source">
      数据来源：<a class="source-link" href="${escapeHtml(
        weather.source.url
      )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
        weather.source.name
      )}</a>。天气数据仅供参考，出行前请关注最新预报与预警。
    </footer>
  </main>
</body>
</html>`;
}

module.exports = { renderWeatherPage };
