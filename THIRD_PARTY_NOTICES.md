# Third-party software

| What | Where | License |
|---|---|---|
| ZXing for JavaScript (`@zxing/library` 0.21.3): the decoder of the camera when the browser has no `BarcodeDetector` | `api/src/main/resources/web/zxing.min.js` (as published: `umd/index.min.js`) | Apache License 2.0, https://github.com/zxing-js/library |
| Leaflet 1.9.4 (Copyright (c) 2010-2023, Volodymyr Agafonkin; Copyright (c) 2010-2011, CloudMade): the maps of the deliveries | `api/src/main/resources/web/leaflet.js`, `leaflet.css` (as published: `dist/`) | BSD 2-Clause, https://github.com/Leaflet/Leaflet |
| The maps themselves: tiles and search of addresses (Nominatim) of OpenStreetMap, at their servers (never copied here) | `tile.openstreetmap.org`, `nominatim.openstreetmap.org` | the data © OpenStreetMap contributors, ODbL; their usage policies (light use, attribution shown on every map) |
| Capacitor 8 (`@capacitor/core`, `@capacitor/android`, `@capacitor/app`, `@capacitor/cli`): the app of Android | `mobile/` (from npm at the build) | MIT, https://github.com/ionic-team/capacitor |
