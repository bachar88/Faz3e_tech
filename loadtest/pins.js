import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://api:8000';

const VIEWPORTS = [
  [10.150, 36.780, 10.215, 36.830],
  [10.050, 36.720, 10.330, 36.900],
  [9.600, 36.400, 10.800, 37.200],
  [10.700, 34.700, 10.820, 34.790],
  [10.560, 35.790, 10.660, 35.860],
  [9.500, 34.300, 11.300, 36.900],
];

export const options = {
  scenarios: {
    pins: {
      executor: 'constant-arrival-rate',
      rate: 50,
      timeUnit: '1s',
      duration: '60s',
      preAllocatedVUs: 20,
      maxVUs: 100,
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<100'],
    http_req_failed: ['rate==0'],
    checks: ['rate==1'],
  },
  summaryTrendStats: ['min', 'med', 'p(95)', 'p(99)', 'max'],
};

export default function () {
  const box = VIEWPORTS[Math.floor(Math.random() * VIEWPORTS.length)];
  const res = http.get(`${BASE_URL}/pins?bbox=${box.join(',')}`, {
    headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    tags: { name: 'GET /pins' },
  });
  check(res, {
    'status is 200': (r) => r.status === 200,
    'is a FeatureCollection': (r) => r.json('type') === 'FeatureCollection',
  });
}
