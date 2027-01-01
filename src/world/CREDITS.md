# World credits

## Geodata and imagery

- **Overture Maps (land use, places)**. ODbL 1.0 (base) / CDLA Permissive 2.0 (places). https://docs.overturemaps.org/attribution/  
  Obtained via https://github.com/aarondcarr/doorstep/releases/download/data-2026-11-18.0-elev/doorstep-raw-2026-11-18.0-elev.tar.gz (release 2026-11-18.0)
- **DataSF Building Footprints (ynuv-fyni, LiDAR heights) and Assessor Roll (wv5m-vpq2)**. PDDL 1.0. https://data.sfgov.org/d/ynuv-fyni  
  Obtained via https://raw.githubusercontent.com/duolahypercho/earthonline/c8c1f53a5e8e6f1e91e2cdf27ad36363ac568c6c/public/data/sf/sf-building-record.json.gz
- **USGS 3D Elevation Program 1/3 arc-second DEM**. Public domain. https://www.usgs.gov/3d-elevation-program  
  Obtained via https://github.com/aarondcarr/doorstep/releases/download/data-2026-11-18.0-elev/doorstep-raw-2026-11-18.0-elev.tar.gz (dem-sf.npz crop of https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/n38w123/USGS_13_n38w123.tif)
- **Terrain Tiles on AWS (Mapzen/Tilezen; USGS 3DEP/NED, SRTM, NOAA bathymetry)**. Open (see attribution). https://github.com/tilezen/joerd/blob/master/docs/attribution.md  
  Obtained via https://s3.amazonaws.com/elevation-tiles-prod/
- **Meta & WRI High Resolution Canopy Height Maps**. CC BY 4.0. https://registry.opendata.aws/dataforgood-fb-forests/  
  Obtained via https://s3.amazonaws.com/dataforgood-fb-data/forests/v1/alsgedi_global_v6_float/chm/
- **OpenStreetMap**. ODbL 1.0, (c) OpenStreetMap contributors. https://www.openstreetmap.org/copyright  
  Obtained via https://s3.amazonaws.com/osm-pds/2026/planet-261228.osm.pbf
- **Copernicus Sentinel-2 L2A true colour imagery (2025)**. Copernicus open data (free, full and open). https://sentinels.copernicus.eu/  
  Obtained via gs://gcp-public-data-sentinel-2 S2A_MSIL2A_20251017T185831_N0511_R113_T10SEH_20251017T220317.SAFE, S2A_MSIL2A_20251017T185831_N0511_R113_T10SEG_20251017T220317.SAFE
- **DataSF curbs, street centerlines and pavement condition (3psu-pn9h and related), with OpenStreetMap**. PDDL 1.0 (DataSF); ODbL 1.0, (c) OpenStreetMap contributors. https://data.sfgov.org/  
  Obtained via github.com/unable12/slop-sanfrancisco and github.com/duolahypercho/earthonline

Contains modified Copernicus Sentinel data 2025. Map data © OpenStreetMap contributors, available under the Open Database License.

Google Maps data was not used. No API key was available, so the world is built from open data only.

## Materials

All PBR textures, decals and HDRIs are CC0 1.0 from [Poly Haven](https://polyhaven.com/license) and [ambientCG](https://docs.ambientcg.com/license/), fetched through the [zuujis-cc0](https://github.com/zuujis-cc0) mirror.

Surfaces: `Asphalt031`, `Asphalt021`, `Concrete034`, `Concrete030`, `Grass004`, `Ground037`, `cliff_side`, `coast_sand_01`, `park_dirt`, `forest_ground_04`, `white_stucco`, `painted_plaster_wall`, `red_brick_03`, `Bricks097`, `factory_brick`, `WoodSiding005`, `sandstone_blocks_08`, `concrete_wall_008`, `concrete_tile_facade`, `granite_tile`, `bitumen`, `gravel_concrete`, `clay_roof_tiles_02`, `RoofingTiles013A`, `rubble`, `damaged_concrete_floor`, `brick_pavement_02`, `corrugated_iron`, `Metal032`, `Fabric030`, `weathered_planks`, `long_white_tiles`, `Bricks085`, `brick_wall_02`, `whitewashed_brick`, `marble_01`, `ribbed_concrete_wall`, `Concrete008`, `rectangular_facade_tiles`, `concrete_floor_damaged_01`, `large_grey_tiles`, `concrete_tiles_02`, `painted_metal_shutter`, `WoodSiding008`.

Decals and grime: `Leaking001`, `Leaking006`, `SurfaceImperfections003`, `concrete_floor_worn_001`, `ManholeCover001`, `ManholeCover005`, `AsphaltDamage001`, `Door001`.

Interior HDRIs: `aft_lounge`, `anniversary_lounge`, `art_studio`, `blender_institute`, `cinema_lobby`, `combination_room`, `comfy_cafe`, `de_balie`, `decor_shop`, `gear_store`, `hotel_room`, `lythwood_lounge`, `lythwood_room`, `newman_lobby`, `phone_shop`, `poly_haven_studio`, `reading_room`, `relax_inn_seaview_suite`, `small_empty_room_3`, `warm_bar`, `warm_restaurant`, `witsand_woolshop`, `wooden_lounge`.

Dev harness sky: `table_mountain_1_puresky`.

Storefront names are invented. Signs are rendered with the Tinos, Arimo, Liberation Sans and WenQuanYi fonts.
