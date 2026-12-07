// Synthetic responses written from each vendor's docs; not recorded from real accounts.
// Tempest: https://apidocs.tempestwx.com/reference/getobservationsbydeviceid ; obs_st order https://weatherflow.github.io/Tempest/api/
// Ecowitt: https://doc.ecowitt.net/ (API v3 device history)
// Netatmo: https://dev.netatmo.com/apidocumentation/weather (getstationsdata, getmeasure); optimize=false body shape (object keyed by epoch seconds)
//   per https://raw.githubusercontent.com/cbornet/netatmo-swagger-decl/master/spec/swagger.yaml and https://raw.githubusercontent.com/philippelt/netatmo-api-python/master/lnetatmo.py
// Ecowitt units/dates/call_back: https://raw.githubusercontent.com/cumulusmx/CumulusMX/main/CumulusMX/Stations/EcowittApi.cs and https://raw.githubusercontent.com/perekskog/ecowitt/main/README.md
export const tempestStations = {
  stations: [{ station_id: 1, name: 'Home', latitude: 38.509, longitude: -122.813, devices: [
    { device_id: 11, device_type: 'HB' },
    { device_id: 22, device_type: 'ST' },
  ] }],
};
// rows: [epochS, tempC, rainMm]
export const tempestObs = (rows) => ({ obs: rows.map(([t, c, mm]) => [t, 0, 0, 0, 0, 0, 0, c, 50, 0, 0, 0, mm, 0, 0, 0, 0, 1]) });
export const ecowittList = (obj) => ({ code: 0, msg: 'success', data: obj });
export const netatmoStations = { body: { devices: [{
  _id: '70:ee:50:00:00:01', station_name: 'Yard', place: { timezone: 'America/Los_Angeles', location: [-122.813, 38.509] },
  modules: [{ _id: '02:00:00:00:00:02', type: 'NAModule1' }, { _id: '05:00:00:00:00:03', type: 'NAModule3' }, { _id: '03:00:00:00:00:04', type: 'NAModule4' }],
}] } };
