'use strict';

const LOCATION = {
  name: '杭州',
  latitude: 30.2741,
  longitude: 120.1551,
  timezone: 'Asia/Shanghai',
};

const WEATHER_CODES = {
  0: { label: '晴', icon: '☀️' },
  1: { label: '大部晴朗', icon: '🌤️' },
  2: { label: '局部多云', icon: '⛅' },
  3: { label: '阴', icon: '☁️' },
  45: { label: '有雾', icon: '🌫️' },
  48: { label: '雾凇', icon: '🌫️' },
  51: { label: '小毛毛雨', icon: '🌦️' },
  53: { label: '毛毛雨', icon: '🌦️' },
  55: { label: '浓毛毛雨', icon: '🌧️' },
  56: { label: '冻毛毛雨', icon: '🌧️' },
  57: { label: '强冻毛毛雨', icon: '🌧️' },
  61: { label: '小雨', icon: '🌦️' },
  63: { label: '中雨', icon: '🌧️' },
  65: { label: '大雨', icon: '🌧️' },
  66: { label: '冻雨', icon: '🌧️' },
  67: { label: '强冻雨', icon: '🌧️' },
  71: { label: '小雪', icon: '🌨️' },
  73: { label: '中雪', icon: '🌨️' },
  75: { label: '大雪', icon: '❄️' },
  77: { label: '雪粒', icon: '🌨️' },
  80: { label: '小阵雨', icon: '🌦️' },
  81: { label: '阵雨', icon: '🌧️' },
  82: { label: '强阵雨', icon: '⛈️' },
  85: { label: '小阵雪', icon: '🌨️' },
  86: { label: '强阵雪', icon: '❄️' },
  95: { label: '雷阵雨', icon: '⛈️' },
  96: { label: '雷暴伴冰雹', icon: '⛈️' },
  99: { label: '强雷暴伴冰雹', icon: '⛈️' },
};

function weatherInfo(code) {
  return WEATHER_CODES[code] || { label: '天气未知', icon: '🌡️' };
}

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function describeWeather(code) {
  const info = weatherInfo(code);
  return { weather_code: code, weather_label: info.label, weather_icon: info.icon };
}

class WeatherError extends Error {
  constructor(message, status = 502, code = 'WEATHER_UPSTREAM_ERROR') {
    super(message);
    this.name = 'WeatherError';
    this.status = status;
    this.code = code;
  }
}

function normalizeWeather(raw) {
  const daily = raw && raw.daily;
  const current = raw && raw.current;
  const requiredDailyArrays = [
    'time',
    'weather_code',
    'temperature_2m_max',
    'temperature_2m_min',
    'precipitation_probability_max',
    'wind_speed_10m_max',
    'uv_index_max',
  ];

  if (!current || !daily || !Array.isArray(daily.time) || daily.time.length < 5) {
    throw new WeatherError('天气服务返回的数据不完整，请稍后重试');
  }
  for (const key of requiredDailyArrays) {
    if (!Array.isArray(daily[key]) || daily[key].length !== daily.time.length) {
      throw new WeatherError('天气服务返回的数据格式异常，请稍后重试');
    }
  }

  const days = daily.time.map((date, index) => ({
    date,
    ...describeWeather(daily.weather_code[index]),
    temp_max: numberOrNull(daily.temperature_2m_max[index]),
    temp_min: numberOrNull(daily.temperature_2m_min[index]),
    precipitation_probability: numberOrNull(daily.precipitation_probability_max[index]),
    wind_speed_max: numberOrNull(daily.wind_speed_10m_max[index]),
    uv_index: numberOrNull(daily.uv_index_max[index]),
  }));

  return {
    location: { ...LOCATION },
    today: String(current.time || days[0].date).slice(0, 10),
    observed_at: current.time || null,
    current: {
      ...describeWeather(current.weather_code),
      temperature: numberOrNull(current.temperature_2m),
      apparent_temperature: numberOrNull(current.apparent_temperature),
      humidity: numberOrNull(current.relative_humidity_2m),
      wind_speed: numberOrNull(current.wind_speed_10m),
    },
    daily: days,
    source: {
      name: 'Open-Meteo',
      url: 'https://open-meteo.com/',
    },
  };
}

class WeatherService {
  constructor({ fetchImpl, now, cacheTtlMs = 15 * 60 * 1000 } = {}) {
    this.fetchImpl = fetchImpl || global.fetch;
    this.now = now || Date.now;
    this.cacheTtlMs = cacheTtlMs;
    this.cachedAt = 0;
    this.cachedWeather = null;
    this.pending = null;
  }

  getWeather() {
    if (this.cachedWeather && this.now() - this.cachedAt < this.cacheTtlMs) {
      return Promise.resolve(this.cachedWeather);
    }
    if (this.pending) return this.pending;

    this.pending = this._fetchWeather().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  async _fetchWeather() {
    if (typeof this.fetchImpl !== 'function') {
      throw new WeatherError('当前运行环境不支持天气数据请求', 500, 'WEATHER_FETCH_UNAVAILABLE');
    }

    const params = new URLSearchParams({
      latitude: String(LOCATION.latitude),
      longitude: String(LOCATION.longitude),
      current:
        'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m',
      daily:
        'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,uv_index_max',
      timezone: LOCATION.timezone,
      past_days: '4',
      forecast_days: '5',
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await this.fetchImpl(
        `https://api.open-meteo.com/v1/forecast?${params.toString()}`,
        { headers: { Accept: 'application/json' }, signal: controller.signal }
      );
      if (!response.ok) {
        throw new WeatherError('天气服务暂时不可用，请稍后重试');
      }
      const payload = await response.json();
      const weather = normalizeWeather(payload);
      this.cachedWeather = weather;
      this.cachedAt = this.now();
      return weather;
    } catch (err) {
      if (err instanceof WeatherError) throw err;
      throw new WeatherError('获取杭州天气失败，请检查网络后重试');
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = { WeatherService, WeatherError, normalizeWeather, weatherInfo };
