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

// Synthetic current-conditions response, shaped after https://developer.weather.com/docs/openapi/pws-observations-current-conditions-2-0
// (units=e). The page could not be fetched when this was written (it answered 404), so the field names are from memory
// of the documented shape: verify against a real account. The station ID and place are made up.
export function wuCurrent({ stationID = 'KXXTEST12', neighborhood = 'Test Hill', lat = 38.509, lon = -122.813 } = {}) {
  return {
    observations: [{
      stationID, obsTimeUtc: '2026-06-10T19:00:00Z', obsTimeLocal: '2026-06-10 12:00:00', neighborhood,
      softwareType: 'test', country: 'US', solarRadiation: 500, lon, realtimeFrequency: null, epoch: 1781118000, lat,
      uv: 3, winddir: 270, humidity: 60, qcStatus: 1,
      imperial: { temp: 70, heatIndex: 70, dewpt: 55, windChill: 70, windSpeed: 4, windGust: 6, pressure: 30.01, precipRate: 0, precipTotal: 0, elev: 120 },
    }],
  };
}
