'use strict';

const LOCATION = {
  city: '杭州',
  latitude: 30.2741,
  longitude: 120.1551,
};

const FORECAST_URL =
  'https://api.open-meteo.com/v1/forecast' +
  '?latitude=30.2741&longitude=120.1551' +
  '&daily=weather_code,temperature_2m_max,temperature_2m_min,' +
  'precipitation_sum,precipitation_probability_max,wind_speed_10m_max' +
  '&timezone=Asia%2FShanghai&past_days=4&forecast_days=1';

const SOURCE_URL = 'https://open-meteo.com/';

const WEATHER_CODES = {
  0: '晴',
  1: '大部晴朗',
  2: '局部多云',
  3: '阴',
  45: '雾',
  48: '雾凇',
  51: '小毛毛雨',
  53: '毛毛雨',
  55: '强毛毛雨',
  56: '冻毛毛雨',
  57: '强冻毛毛雨',
  61: '小雨',
  63: '中雨',
  65: '大雨',
  66: '冻雨',
  67: '强冻雨',
  71: '小雪',
  73: '中雪',
  75: '大雪',
  77: '雪粒',
  80: '小阵雨',
  81: '阵雨',
  82: '强阵雨',
  85: '小阵雪',
  86: '强阵雪',
  95: '雷暴',
  96: '雷暴伴冰雹',
  99: '强雷暴伴冰雹',
};

const FALLBACK_WEATHER = {
  city: '杭州',
  range: { start: '2026-12-20', end: '2026-12-24' },
  summary: '最高 10.1℃，最低 -6.3℃；累计降水 11.9 mm。',
  advice: [
    '累计降水较明显，建议随身携带雨具，雨天出行预留更多时间。',
    '最低气温较低，注意添衣保暖。',
  ],
  days: [
    {
      date: '2026-12-20',
      condition: '中雪',
      weather_code: 73,
      temp_max: 3.7,
      temp_min: -3.4,
      precipitation: 2,
      precipitation_probability: 100,
      wind_speed_max: 16.2,
    },
    {
      date: '2026-12-21',
      condition: '雾',
      weather_code: 45,
      temp_max: 5.5,
      temp_min: -6.3,
      precipitation: 0,
      precipitation_probability: 0,
      wind_speed_max: 6,
    },
    {
      date: '2026-12-22',
      condition: '雾',
      weather_code: 45,
      temp_max: 10,
      temp_min: -2.9,
      precipitation: 0,
      precipitation_probability: 0,
      wind_speed_max: 4.8,
    },
    {
      date: '2026-12-23',
      condition: '毛毛雨',
      weather_code: 53,
      temp_max: 10.1,
      temp_min: 3.6,
      precipitation: 1.7,
      precipitation_probability: 100,
      wind_speed_max: 9.6,
    },
    {
      date: '2026-12-24',
      condition: '小雨',
      weather_code: 61,
      temp_max: 8,
      temp_min: 6,
      precipitation: 8.2,
      precipitation_probability: 96,
      wind_speed_max: 16.2,
    },
  ],
  source: { name: 'Open-Meteo', url: SOURCE_URL },
  queried_at: '2026-12-24',
  is_fallback: true,
  is_stale: false,
  notice: '天气服务暂时不可用，以下为 2026 年 12 月 24 日查询的历史快照，不代表实时天气。',
};

function finiteNumber(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`天气数据缺少有效字段：${field}`);
  }
  return value;
}

function normalizeWeather(payload, queriedAt) {
  const daily = payload && payload.daily;
  const dates = daily && daily.time;
  if (!Array.isArray(dates) || dates.length !== 5) {
    throw new Error('天气服务未返回完整的五日数据');
  }

  const requiredArrays = [
    'weather_code',
    'temperature_2m_max',
    'temperature_2m_min',
    'precipitation_sum',
    'wind_speed_10m_max',
  ];
  for (const field of requiredArrays) {
    if (!Array.isArray(daily[field]) || daily[field].length !== 5) {
      throw new Error(`天气数据字段不完整：${field}`);
    }
  }

  const days = dates.map((date, index) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error('天气数据包含无效日期');
    }

    const probability = daily.precipitation_probability_max
      ? daily.precipitation_probability_max[index]
      : null;
    if (probability !== null && probability !== undefined) {
      finiteNumber(probability, 'precipitation_probability_max');
    }

    const code = finiteNumber(daily.weather_code[index], 'weather_code');
    return {
      date,
      condition: WEATHER_CODES[code] || '未知天气',
      weather_code: code,
      temp_max: finiteNumber(daily.temperature_2m_max[index], 'temperature_2m_max'),
      temp_min: finiteNumber(daily.temperature_2m_min[index], 'temperature_2m_min'),
      precipitation: finiteNumber(daily.precipitation_sum[index], 'precipitation_sum'),
      precipitation_probability: probability == null ? null : probability,
      wind_speed_max: finiteNumber(daily.wind_speed_10m_max[index], 'wind_speed_10m_max'),
    };
  });

  const maxTemperature = Math.max(...days.map((day) => day.temp_max));
  const minTemperature = Math.min(...days.map((day) => day.temp_min));
  const precipitation = days.reduce((total, day) => total + day.precipitation, 0);
  const advice = [];

  if (precipitation >= 5) {
    advice.push('累计降水较明显，建议随身携带雨具，雨天出行预留更多时间。');
  } else if (precipitation > 0) {
    advice.push('部分日期有降水，出门可备伞，并留意临近预报。');
  } else {
    advice.push('总体降水较少，适合户外活动，仍建议关注临近天气变化。');
  }
  if (minTemperature < 0) {
    advice.push('最低气温较低，注意添衣保暖。');
  }

  return {
    city: LOCATION.city,
    range: { start: days[0].date, end: days[days.length - 1].date },
    summary: `最高 ${formatNumber(maxTemperature)}℃，最低 ${formatNumber(
      minTemperature
    )}℃；累计降水 ${formatNumber(precipitation)} mm。`,
    advice,
    days,
    source: { name: 'Open-Meteo', url: SOURCE_URL },
    queried_at: queriedAt,
    is_fallback: false,
    is_stale: false,
    notice: '',
  };
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

class WeatherService {
  constructor({ fetchImpl = fetch, cacheTtlMs = 10 * 60 * 1000 } = {}) {
    this.fetchImpl = fetchImpl;
    this.cacheTtlMs = cacheTtlMs;
    this.cache = null;
    this.lastGood = null;
  }

  async getFiveDayWeather({ force = false } = {}) {
    if (!force && this.cache && Date.now() - this.cache.savedAt < this.cacheTtlMs) {
      return this.cache.data;
    }

    try {
      const response = await this.fetchImpl(FORECAST_URL, {
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        throw new Error(`天气服务响应异常：HTTP ${response.status}`);
      }
      const payload = await response.json();
      const data = normalizeWeather(payload, new Date().toISOString());
      this.lastGood = data;
      this.cache = { savedAt: Date.now(), data };
      return data;
    } catch (error) {
      if (this.lastGood) {
        return {
          ...this.lastGood,
          is_fallback: true,
          is_stale: true,
          notice: '天气服务暂时不可用，以下为最近一次成功获取的数据。',
        };
      }
      return { ...FALLBACK_WEATHER, days: FALLBACK_WEATHER.days.map((day) => ({ ...day })) };
    }
  }
}

module.exports = {
  WeatherService,
  normalizeWeather,
  formatNumber,
  FORECAST_URL,
  FALLBACK_WEATHER,
};
