// Synthetic response written from https://developer.weather.com/docs/openapi/pws-historical-2-0
// (hourly history, units=e); not recorded from a real account.
export function wuHourly(dayStartUtcS, rows) {
  return {
    observations: rows.map(([tempAvg, tempHigh, tempLow, precipTotal], i) => ({
      stationID: 'KCASEBAS99',
      tz: 'America/Los_Angeles',
      epoch: dayStartUtcS + i * 3600,
      qcStatus: 1,
      imperial: { tempAvg, tempHigh, tempLow, precipRate: 0, precipTotal },
    })),
  };
}
