// Synthetic device-info response, shaped after https://doc.ecowitt.net/web/#/apiv3en?page_id=17 (API v3, device/info).
// The page is script-rendered and could not be fetched when this was written, so the field names are from memory of the
// documented shape: verify against a real account. The MAC, name and place are made up.
export function ecowittInfo({ name = 'Test station', mac = 'AA:BB', latitude = 38.509, longitude = -122.813 } = {}) {
  return {
    code: 0,
    msg: 'success',
    time: '1781118000',
    data: { id: 1, name, mac, type: 1, date_zone_id: 'America/Los_Angeles', createtime: 1700000000, longitude, latitude, stationtype: 'GW1100A_V2.1.4', iotdevice_list: [] },
  };
}
