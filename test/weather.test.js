'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const { ApiServer } = require('../src/api/server');
const { WeatherService, WeatherError, normalizeWeather } = require('../src/services/weather');

function rawWeather() {
  return {
    current: {
      time: '2026-12-24T16:00',
      temperature_2m: 7.9,
      relative_humidity_2m: 90,
      apparent_temperature: 6.3,
      weather_code: 3,
      wind_speed_10m: 4.9,
    },
    daily: {
      time: ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'],
      weather_code: [45, 53, 61, 51, 1],
      temperature_2m_max: [10, 10.1, 8, 10.3, 3],
      temperature_2m_min: [-2.9, 3.6, 6, 0.9, -3.5],
      precipitation_probability_max: [0, 100, 96, 36, 0],
      wind_speed_10m_max: [4.8, 9.6, 16.2, 19.3, 16.9],
      uv_index_max: [3.95, 0.9, 0.5, 4.05, 3.9],
    },
  };
}

function jsonResponse(body, ok = true) {
  return { ok, status: ok ? 200 : 503, json: async () => body };
}

test('normalizeWeather 映射杭州当前天气与逐日字段', () => {
  const result = normalizeWeather(rawWeather());
  assert.equal(result.location.name, '杭州');
  assert.equal(result.today, '2026-12-24');
  assert.equal(result.current.temperature, 7.9);
  assert.equal(result.current.weather_label, '阴');
  assert.equal(result.daily.length, 5);
  assert.deepEqual(
    result.daily.map((day) => day.weather_label),
    ['有雾', '毛毛雨', '小雨', '小毛毛雨', '大部晴朗']
  );
  assert.equal(result.daily[2].temp_max, 8);
  assert.equal(result.daily[2].precipitation_probability, 96);
  assert.equal(result.source.name, 'Open-Meteo');
});

test('normalizeWeather 拒绝长度不一致的逐日数据', () => {
  const raw = rawWeather();
  raw.daily.time.pop();
  assert.throws(() => normalizeWeather(raw), WeatherError);
});

test('WeatherService 缓存有效期内的请求', async () => {
  let calls = 0;
  let now = 1000;
  const service = new WeatherService({
    now: () => now,
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(rawWeather());
    },
  });

  const first = await service.getWeather();
  now += 15 * 60 * 1000 - 1;
  const second = await service.getWeather();
  assert.equal(first, second);
  assert.equal(calls, 1);

  now += 2;
  await service.getWeather();
  assert.equal(calls, 2);
});

test('WeatherService 合并并发请求并在失败后允许重试', async () => {
  let calls = 0;
  let rejectFirst;
  const service = new WeatherService({
    fetchImpl: () => {
      calls += 1;
      if (calls === 1) {
        return new Promise((resolve, reject) => {
          rejectFirst = reject;
        });
      }
      return Promise.resolve(jsonResponse(rawWeather()));
    },
  });

  const pendingA = service.getWeather();
  const pendingB = service.getWeather();
  assert.equal(pendingA, pendingB);
  rejectFirst(new Error('network down'));
  await assert.rejects(pendingA, /获取杭州天气失败/);
  const weather = await service.getWeather();
  assert.equal(weather.daily.length, 5);
  assert.equal(calls, 2);
});

test('GET /weather 返回页面，GET /api/weather/hangzhou 返回数据', async () => {
  const weather = normalizeWeather(rawWeather());
  const server = new ApiServer({
    port: 0,
    weatherService: { getWeather: async () => weather },
  });
  const address = await server.listen(0);
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const page = await fetch(base + '/weather');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /杭州/);
    assert.match(html, /近 5 天（含今日）/);
    assert.match(html, /未来 5 天/);

    const response = await fetch(base + '/api/weather/hangzhou');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /max-age=900/);
    const body = await response.json();
    assert.equal(body.location.name, '杭州');
    assert.equal(body.daily.length, 5);
  } finally {
    await server.close();
  }
});

test('天气上游异常通过 API 返回 502 和稳定错误码', async () => {
  const server = new ApiServer({
    port: 0,
    weatherService: {
      getWeather: async () => {
        throw new WeatherError('天气服务暂时不可用，请稍后重试');
      },
    },
  });
  const address = await server.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/weather/hangzhou`);
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'WEATHER_UPSTREAM_ERROR');
  } finally {
    await server.close();
  }
});

test('天气页内联脚本可通过 JavaScript 语法解析', () => {
  const html = fs.readFileSync(
    require('node:path').join(__dirname, '..', 'src', 'web', 'weather.html'),
    'utf8'
  );
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, '应包含内联脚本');
  new vm.Script(match[1]);
});
