# Skywatch

**Which plane is crossing the summit, and could I actually see it?**

Skywatch projects ADS-B aircraft reports onto a webcam, video, or still photo. Pick a bearing in the image and follow it on the map. Then check whether a ridge or the curvature of Earth blocks the view.

![Five simulated aircraft over Mount Rainier beside radar and a synchronized traffic list](docs/camera.jpg)

_Mount Rainier at sunset through the project camera. This screenshot uses a zoomed photo with simulated flights for illustration._

[Run locally](#run-locally) · [Explore the demo](#explore-the-demo) · [Engineering notes](#engineering-notes) · [Connect a camera](#connect-a-camera)

## Run locally

Install Node.js 24 or later and npm. From a clone of this repository, run

```sh
npm ci
npm run build
npm start
```

Open [Skywatch on localhost](http://127.0.0.1:48381/). The first launch uses an illustrated landscape, fictional landmarks, and six simulated aircraft. Five are in frame. The sixth is behind the camera. No flight service or API key is needed for the demo. The map loads tiles from OpenStreetMap.

## Explore the demo

![Illustrated mountain scene with aircraft, labeled peaks and the camera sector on radar](docs/dashboard.jpg)

1. Switch between **In frame** and **Nearby**. Select a flight to find it in the scene. Green markers are on the camera side of the summit plane. Amber markers are farther away.
2. Choose **Split**, then **Draw to summit**. Follow the same bearing through the camera view and the map. Click another point in either view to compare angles.
3. In **Visibility & range**, change the inspection distance. The blue curve shows the minimum altitude imposed by Earth’s curvature. The amber curve includes terrain. Each flight is filtered at its own bearing and distance, independent of the chart cursor.

![Bearing map beside the altitude cutoff and exaggerated Earth cross section](docs/analysis.jpg)

### Align after dark

Choose **Source → Night sky**, then open **Layers**. Hide aircraft to isolate the star field. With your own dated still, set the UTC time and mark known stars to constrain the camera orientation. A clock error can look like an alignment error.

![Star overlay above the demo skyline with layer controls open](docs/night.jpg)

## Engineering notes

| Problem                                                 | Design decision                                                                                                                                                                                                                                                  |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A flat map gives the wrong vertical angle at long range | [Projection](geometry.mjs) converts WGS84 coordinates to Earth-centered Cartesian coordinates and then to local east, north, and up. Camera rotation, field of view, and radial distortion map each ray to a pixel.                                              |
| Multiple receivers report the same aircraft             | [Fusion](traffic.cjs) groups reports by aircraft address and keeps position and velocity together from the freshest valid fix. Other sources can fill missing identification fields.                                                                             |
| Several tabs can multiply upstream requests             | One Node process owns provider cooldowns, in-flight requests, and replay buffers. [React Query](src/client.jsx) requests updates through [TanStack Start server functions](src/feeds.js) while a live tab is visible. Providers have no background polling loop. |
| The display and a debug report can disagree             | The renderer and export use [one assessment function](diagnostics.js) for projection and rejection reasons. A report can distinguish an expired position from a terrain obstruction or a point outside the frame.                                                |

The browser draws the overlay with Canvas and DOM labels. Leaflet handles the bearing map. Replay keeps five minutes by default, configurable from one to thirty minutes. Restarting the server clears the in-memory buffer. Live mode can sound an alert when a flight enters the frame.

## Connect a camera

- Use **Open media** for a still or video, or **Source → Webcam** for a browser camera. In **Align**, set the camera position, elevation, approximate heading, and field of view. Mark widely separated references, fit the view, and check it against another landmark.
- Installation creates local copies of the four `*.example.json` files without replacing existing settings. Supply landmarks and sightlines in `calibration.json` and terrain samples in `ridge.json`. Coordinates use latitude and longitude in degrees followed by elevation in metres. The first peak defines the summit plane. The illustrated terrain is only for the demo.
- Save a startup profile and restart the server to change the flight search center. **Start live feeds** enables the selected [providers](providers.cjs). The default pair is adsb.lol and adsb.fi. Optional server environment variables are `ADSB_KEY`, `AIRPLANES_LIVE_API_KEY`, and `ADSBX_API_KEY`. Check each provider’s access rules before use.
- Live queries send the startup location to selected providers. Map requests reveal the viewed area to the tile server. **Debug** exports can include camera coordinates, settings, and flight history. Review them before sharing.

### Development

Run `npm run check` for ESLint, formatting, and Node tests. Run `npm run build` after editing the client. Tests cover projection round trips, synthetic calibration, horizon cutoffs, stale reports, replay gaps, and shared requests across tabs.

**Limits.** The visibility chart uses a spherical Earth approximation and sampled terrain. Weather, local obstacles, delayed reports, and altitude reference differences affect real sightings. Use this for observation only, never for navigation or flight safety.

### Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Sky positions use [Astronomy Engine](https://github.com/cosinekitty/astronomy) and a star catalog derived from [D3 Celestial](https://github.com/ofrohn/d3-celestial) under its [included license](stars-LICENSE.txt). Live adapters support [adsb.lol](https://www.adsb.lol/) ([ODbL](https://opendatacommons.org/licenses/odbl/1-0/)), [adsb.fi](https://adsb.fi/), [Airplanes.live](https://airplanes.live/), and [ADS-B Exchange](https://www.adsbexchange.com/).
