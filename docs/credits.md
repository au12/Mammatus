# Credits

[Back to the front page](../README.md)

Mammatus is original work under the [MIT license](../LICENSE). It stands on open data and pictures that other people
made and gave away.

## Weather

Model data: NOAA (HRRR, RRFS, GFS via the NOAA Open Data Dissemination program) and ECMWF open data
(IFS, AIFS; CC BY 4.0). Radar: NOAA MRMS. Lightning: NOAA GOES-R Geostationary Lightning Mapper.
Fronts: NOAA/NWS Weather Prediction Center. Satellite: courtesy of SSEC, University of Wisconsin–Madison
(RealEarth). Alerts: National Weather Service. Aurora: NOAA Space Weather Prediction Center.
Point forecasts, soundings and place search: Open-Meteo (CC BY 4.0). Airport observations: NOAA Aviation Weather Center.

## The Earth

Terrain: [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) (Mapzen/Tilezen Joerd), which
contains 3DEP, SRTM and GMTED2010 content courtesy of the U.S. Geological Survey, ETOPO1 content courtesy
of NOAA, and national elevation data from Austria, Australia, Canada, Europe (EU-DEM), Mexico, New Zealand,
Norway and the UK ([full attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)).
In the far north: ArcticDEM, created from DigitalGlobe, Inc., imagery and funded under National Science Foundation
awards 1043681, 1559691 and 1542736, put on sea level with the EGM96 geoid (NASA and NIMA).
Land cover: [ESA WorldCover](https://esa-worldcover.org) 10 m 2021 v200, © ESA WorldCover project / contains modified
Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium (CC BY 4.0).
Basemap: Natural Earth, US Census via us-atlas. Earth imagery: NASA Blue Marble & Black Marble.
Satellite base map: Esri World Imagery (Esri, Maxar, Earthstar Geographics, and the GIS User Community).
Sentinel-2 base map: [Sentinel-2 cloudless 2024](https://s2maps.eu) by EOX IT Services GmbH (contains
modified Copernicus Sentinel data 2024). The cloud atlas's pictures and the screenshots show Sentinel-2 cloudless 2016 by EOX IT Services GmbH
(contains modified Copernicus Sentinel data 2016), CC BY 4.0.

## The night

Stars: Yale Bright Star Catalog. Constellation figures: [d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn (BSD-3).
Constellation borders: N. G. Roman 1987, from CDS catalog VI/42. The Milky Way: see
[the sources of the base assets](../tools/fetch_sources.sh).
The Moon: NASA's Scientific Visualization Studio, CGI Moon Kit (Lunar Reconnaissance Orbiter).
Jupiter, Saturn, Mars: [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0), after NASA's missions.
Orbits: [CelesTrak](https://celestrak.org). The orbit model is SGP4 as published by the US Space Force and revised by D. Vallado and others.

The eight showpieces, each credited on its card, too (all CC BY 4.0):

- Orion Nebula: ESO/Igor Chekalin
- Pleiades: NOIRLab/NSF/AURA/T.A. Rector, R. Cool and WIYN
- Andromeda Galaxy: NASA, ESA, Digitized Sky Survey 2 (Davide De Martin)
- Eagle Nebula: ESO; the pillars: NASA, ESA/Hubble and the Hubble Heritage Team
- Ring Nebula: NASA, ESA and C. Robert O'Dell (Vanderbilt University)
- Whirlpool Galaxy: NASA, ESA, S. Beckwith (STScI) and the Hubble Heritage Team (STScI/AURA)
- Carina Nebula: ESO, VPHAS+ Consortium/Cambridge Astronomical Survey Unit
- Tarantula Nebula: ESO

## Code

QR codes: qrcode-generator (MIT). The atmosphere follows S. Hillaire, *A Scalable and Production Ready Sky and Atmosphere Rendering
Technique* (2020). The convection behind the cumulus was simulated with a small large-eddy model written for this app ([tools/clouds](../tools/clouds)).
