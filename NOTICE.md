# Third-party components

| Component | Location | License |
|---|---|---|
| [Leaflet](https://leafletjs.com) 1.9.4 | `vendor/leaflet/` | BSD 2-Clause (`vendor/leaflet/LICENSE`) |
| [topojson-client](https://github.com/topojson/topojson-client) 3.1.0 | `vendor/topojson-client.min.js` | ISC (`vendor/topojson-client.LICENSE`) |
| [DejaVu Sans Mono](https://dejavu-fonts.github.io/), subset to WOFF2 | `vendor/fonts/` | Bitstream Vera / DejaVu license (`vendor/fonts/DejaVu.LICENSE`) |
| [us-atlas](https://github.com/topojson/us-atlas) 3.0.1, derived from US Census Bureau cartographic boundaries | `data/us-10m.json` | ISC (`data/us-atlas.LICENSE`) |
| [jsfive](https://github.com/usnistgov/jsfive) 0.4.2 (includes pako 2.1.0) | `worker/src/vendor/jsfive.mjs` | Public domain, based on pyfive (BSD); pako MIT/Zlib (`worker/src/vendor/jsfive.LICENSE.txt`) |
| State grid derived from us-atlas | `worker/src/states-grid.js` | ISC |
| Shortwave schedule and its code tables, by Eike Bierwirth ([EiBi](http://www.eibispace.de/)) | `data/shortwave.json`, `tools/eibi/README.TXT` | Free to use, copy and distribute (stated in the README) |

Weather data comes from the US National Weather Service (public domain), the Iowa Environmental Mesonet and Open-Meteo (CC BY 4.0). It is fetched live and not stored in this repository.
