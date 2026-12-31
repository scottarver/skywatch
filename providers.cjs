"use strict";
// Each adapter describes one request and optionally decodes it into {now,ac}.
// Keep tokens server-side. New feeds are opt-in unless marked enabled.
const cal = require("./calibration.json");
const { lat, lon } = cal.profiles.find(
  (p) => p.name === cal.defaultProfile,
).cfg;
const area = `/lat/${lat}/lon/${lon}/dist/100`;
function source(
  name,
  url,
  { keyName, optional = false, enabled = false, decode } = {},
) {
  const key = keyName && process.env[keyName];
  return {
    name,
    url,
    enabled,
    decode,
    missing: keyName && !key && !optional ? keyName : null,
    headers: key ? { "x-api-key": key } : {},
  };
}
module.exports = {
  live: source("adsb.lol", "https://api.adsb.lol/v2" + area, {
    keyName: "ADSB_KEY",
    optional: true,
    enabled: true,
  }),
  fi: source("adsb.fi", "https://opendata.adsb.fi/api/v3" + area, {
    enabled: true,
  }),
  airplanes: source(
    "Airplanes.live",
    `https://api.airplanes.live/v2/point/${lat}/${lon}/100`,
    { keyName: "AIRPLANES_LIVE_API_KEY" },
  ),
  exchange: source(
    "ADS-B Exchange",
    "https://gateway.adsbexchange.com/api/aircraft/v2" + area,
    { keyName: "ADSBX_API_KEY" },
  ),
};
