// Synthetic response written from https://ambientweather.docs.apiary.io/ and
// https://github.com/ambient-weather/api-docs/wiki/Device-Data-Specs; not recorded from a real account.
export const AMBIENT_DEVICES = [
  {
    macAddress: 'AA:BB:CC:DD:EE:FF',
    info: { name: 'Test station', location: 'Santa Rosa airport', coords: { coords: { lat: 38.509, lon: -122.813 }, address: 'Santa Rosa airport' } },
    lastData: { dateutc: 1781080800000, tempf: 61.2 },
  },
];

const MIN5 = 5 * 60000;
// Four 5-minute records, newest first; dailyrainin resets between the last two (midnight).
export const AMBIENT_MIDNIGHT = [
  { dateutc: 1781000000000 + 3 * MIN5, tempf: 50, dailyrainin: 0.02, leafwetness1: 80 },
  { dateutc: 1781000000000 + 2 * MIN5, tempf: 51, dailyrainin: 0.02, leafwetness1: 70 },
  { dateutc: 1781000000000 + 1 * MIN5, tempf: 52, dailyrainin: 0, leafwetness1: 10 },
  { dateutc: 1781000000000, tempf: 53, dailyrainin: 0.3, leafwetness1: 0 },
];
