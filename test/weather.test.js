'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { ApiServer } = require('../src/api/server');
const {
  WeatherService,
  normalizeWeather,
  FALLBACK_WEATHER,
} = require('../src/services/weather');

function forecastPayload() {
  const days = FALLBACK_WEATHER.days;
  return {
    daily: {
      time: days.map((day) => day.date),
      weather_code: days.map((day) => day.weather_code),
      temperature_2m_max: days.map((day) => day.temp_max),
      temperature_2m_min: days.map((day) => day.temp_min),
      precipitation_sum: days.map((day) => day.precipitation),
      precipitation_probability_max: days.map(
        (day) => day.precipitation_probability
      ),
      wind_speed_10m_max: days.map((day) => day.wind_speed_max),
    },
  };
}

test('normalizeWeather 将五日预报转换为页面数据并生成概览', () => {
  const weather = normalizeWeather(forecastPayload(), '2026-12-24T04:00:00.000Z');

  assert.equal(weather.city, '杭州');
  assert.equal(weather.days.length, 5);
  assert.equal(weather.range.start, '2026-12-20');
  assert.equal(weather.range.end, '2026-12-24');
  assert.equal(weather.days[0].condition, '中雪');
  assert.equal(weather.days[4].condition, '小雨');
  assert.match(weather.summary, /最高 10\.1℃/);
  assert.match(weather.summary, /最低 -6\.3℃/);
  assert.match(weather.summary, /11\.9 mm/);
  assert.equal(weather.is_fallback, false);
});

test('normalizeWeather 拒绝不完整或非数值的天气数据', () => {
  const payload = forecastPayload();
  payload.daily.time.pop();

  assert.throws(() => normalizeWeather(payload, '2026-12-24'), /完整的五日数据/);

  const invalid = forecastPayload();
  invalid.daily.temperature_2m_max[0] = null;
  assert.throws(
    () => normalizeWeather(invalid, '2026-12-24'),
    /temperature_2m_max/
  );
});

test('天气服务首次请求失败时返回明确标记的五日快照', async () => {
  const service = new WeatherService({
    fetchImpl: async () => {
      throw new Error('network unavailable');
    },
  });

  const weather = await service.getFiveDayWeather();
  assert.equal(weather.days.length, 5);
  assert.equal(weather.is_fallback, true);
  assert.equal(weather.is_stale, false);
  assert.match(weather.notice, /历史快照/);
});

test('天气服务成功后缓存数据，强制刷新会再次请求', async () => {
  let calls = 0;
  const service = new WeatherService({
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, json: async () => forecastPayload() };
    },
  });

  await service.getFiveDayWeather();
  await service.getFiveDayWeather();
  assert.equal(calls, 1);

  const refreshed = await service.getFiveDayWeather({ force: true });
  assert.equal(calls, 2);
  assert.equal(refreshed.days.length, 5);
});

test('GET /weather 展示五日页面，GET /api/weather 返回结构化数据', async () => {
  const weatherService = new WeatherService({
    fetchImpl: async () => ({ ok: true, json: async () => forecastPayload() }),
  });
  const server = new ApiServer({ weatherService, port: 0 });
  const address = await server.listen(0);
  const base = `http://127.0.0.1:${address.port}`;

  try {
    const pageResponse = await fetch(`${base}/weather`);
    assert.equal(pageResponse.status, 200);
    assert.match(pageResponse.headers.get('content-type'), /text\/html/);
    const html = await pageResponse.text();
    assert.match(html, /杭州近 5 天天气/);
    assert.match(html, /2026-12-20 至 2026-12-24/);
    assert.match(html, /12月20日 · 周日/);
    assert.match(html, /刷新数据/);
    assert.equal((html.match(/class="date-cell"/g) || []).length, 5);

    const apiResponse = await fetch(`${base}/api/weather`);
    assert.equal(apiResponse.status, 200);
    const weather = await apiResponse.json();
    assert.equal(weather.city, '杭州');
    assert.equal(weather.days.length, 5);
    assert.equal(weather.source.name, 'Open-Meteo');
  } finally {
    await server.close();
  }
});
