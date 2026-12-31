# Streets through time

The inner city of Amsterdam, building itself. Press play and about 400 years pass in
60 seconds, with each surviving building rising in the year it was built.

The buildings are real: every building in the inner city, around the Museumplein and on the waterfront of Noord
that still stands today,
from open Dutch registers. See `pipeline/report.md` for the counts.

## Run it

```
npm install
npm run dev      # local page
npm test         # unit tests, and a format check of the building data
npm run build    # type check, then a static site in dist/
```

Every push to `main` is tested, built and published to GitHub Pages
(`.github/workflows/pages.yml`).

## Where things live

| Path | What it does |
|---|---|
| `config/place.json` | The place: name, CBS neighbourhood codes, which of them have a street view, bounding box, camera, first year. Change this to switch to another area, then run the pipeline |
| `config/area.json` | The outline of the map and the wider ones where it dissolves in mist. `pipeline/outline.py` writes it |
| `config/events.json` | What happened in the city: year, headline, one sentence, and the page that confirms it. Belongs to the place |
| `config/landmarks.json` | The landmarks: name, building ids, a fact, and the page that confirms it |
| `config/districts.json` | Squares and parts of the city that have a name on the map but no building of their own, such as Dam Square |
| `config/monuments.json` | Monuments that are not in the building register, with their shape |
| `public/link-preview.jpg` | The image that chats and feeds show for a shared link. The tags for it, with the full address of the site, are at the top of both HTML pages |
| `src/config.ts` | Other settings: play time, rise time, addresses |
| `public/data/buildings.geojson` | The buildings, in the format below. The pipeline and the tests read it, the page does not |
| `public/data/overview.bin` | The same buildings in a compact form, which the page loads first |
| `public/data/shapes/` | Real walls and roofs in squares of 250 m, loaded when the camera comes near |
| `public/data/landmarks.bin` | Real walls and roofs of the landmarks, for the view from afar |
| `public/data/places.json` | Building id to the cafés, churches, museums and so on in it today, from OpenStreetMap (ODbL), with the date of the data |
| `public/data/addresses.json` | Building id to address, for the tap card. Buildings without a registered address, such as sheds, are not in it |
| `pipeline/` | Python scripts that build these files, and the report they write |
| `src/data/` | Loads and checks the building file |
| `src/time/clock.ts` | The one source of time. Map, controls and sound subscribe to it |
| `src/time/pacing.ts` | Gives busy periods more playing time |
| `src/time/rise.ts` | When each building starts to rise, and how |
| `src/map/` | Ground map, building layer, era colours, roads that fade back in time, the limits of the area |
| `src/sound/score.ts` | Writes the song in advance: which note, when, how loud |
| `src/sound/instruments.ts` | The four voices, from low harp (old) to glass bells (new) |
| `src/sound/sound.ts` | Plays the song along with the clock, and mutes it |
| `src/map/ground-colors.ts` | Repaints the street map to match the page |
| `src/map/edges.ts` | Finds the outlines of the buildings, drawn as ink lines |
| `src/map/water-lines.ts` | Lines along the banks, as on engraved maps |
| `config/trams.json` | Tram lines: colours, routes and dates, with sources |
| `pipeline/tram_tracks.py` | The pieces of track that the tram routes are made of |
| `src/map/trams.ts`, `tram-signs.ts` | Draws the tram lines and their stop signs by year |
| `config/ships.json` | Ships: kinds, routes and years, with sources |
| `src/map/ships-layer.ts`, `sailing.ts`, `ship-models.ts` | Draws the ships, where they are at each moment, and their shapes |
| `src/map/opening-view.ts` | The opening view: zooms out until every building is on the screen |
| `src/map/drift.ts` | Turns the camera slowly while time plays |
| `src/map/shapes.ts` | Reads a square of real walls and roofs and turns it into a mesh |
| `src/map/blocks.ts` | Makes plain blocks from the outlines, for far away |
| `src/map/detail.ts` | Decides per square: blocks or real shapes, and what to load first |
| `src/map/shape-store.ts` | Loads the squares, a few at a time |
| `src/map/shapes-layer.ts` | Draws the squares on the map with WebGL, rising by year |
| `src/map/monuments.ts` | Draws the monuments of `config/monuments.json`, which rise like buildings |
| `src/map/names.ts` | The names above the roofs: landmarks, and today's cafés and so on from close by |
| `src/map/selection.ts` | Finds a tapped building |
| `src/street/connect.ts` | The street view: opening, closing, and where a visitor lands |
| `src/street/scene.ts` | Draws the street with three.js. Loads only when someone goes down to the street |
| `src/street/materials.ts` | Shaders for bricks, windows, ground, water and sky |
| `src/street/walking.ts` | Drag, tap and arrow keys |
| `src/street/cell.ts`, `geometry.ts` | Read a square of street data and turn it into meshes |
| `src/ui/` | Timeline, play and mute buttons, tap card, About panel with the credits |
| `how-it-was-made.html`, `made/` | The page about how the map was made. Its numbers, chart and lists of sources are filled in from the config and data files at build time, so they stay right after a refresh. New kinds of data still need a line in its text |
| `count.v5.js` tag at the end of both HTML pages | Counts visits with GoatCounter, at `ams-through-ages.goatcounter.com`. It skips `localhost`. Open the site once with `#toggle-goatcounter` at the end of the address to leave out your own visits in that browser |
| `src/theme.css` | Letters and colours, shared by the map and that page |
| `src/ui/invitation.ts` | Tells a first-time visitor how to play with the map. Shows once per browser, and again from the About panel |

New parts should use `clock.subscribe()`, which passes the new and
the previous state, and `riseStart()` for the exact moment a building appears.

## Events

`config/events.json` holds at least one event for every decade. Never add one
from memory: open a page that confirms the year and the facts, and put its
address in `source`. Headlines have at most 40 characters, because some decades
last less than a second. In a long decade, keep events a few years apart.

## Refresh the building data

```
pip install -r pipeline/requirements.txt
python3 pipeline/build.py                  # rewrites the data file and the report
python3 pipeline/outline.py                # rewrites the outline of the map, run after build.py
python3 pipeline/places.py                 # rewrites today's names of cafés, churches and so on, run after build.py
python3 pipeline/addresses.py              # rewrites the addresses, run after build.py
python3 pipeline/shapes.py                 # rewrites the shapes on the map, run after build.py
python3 pipeline/street.py                 # rewrites the street view data
python3 pipeline/canals.py                 # rewrites the canals and the city wall, run after outline.py
python3 pipeline/trams.py                  # rewrites the tram lines
python3 pipeline/bridges.py                # rewrites the bridges, run after canals.py
python3 pipeline/ships.py                  # rewrites the routes of the ships, run after canals.py
python3 -m unittest discover pipeline      # tests of the cleaning rules
```

Downloads are kept in `pipeline/cache/`, which is not in git. Delete it to fetch
fresh data. A first run of `build.py` takes about six minutes, and of `street.py`
about ten.

| Source | Gives | Licence |
|---|---|---|
| OpenStreetMap, via `tiles.openfreemap.org` | Names of cafés, churches and other places | ODbL |
| BAG, via `api.pdok.nl` | Outline, year, use, status, address | Public domain |
| 3DBAG by tudelft3d and 3DGI, via `api.3dbag.nl` (redirects to `archive.3dbag.nl`) | Height, floors, roof | CC BY 4.0 |
| CBS neighbourhoods 2025, via `api.pdok.nl` | The boundaries of the neighbourhoods | CC BY 4.0 |
| BGT, via `api.pdok.nl` | Canals, bridges and tram tracks on the map. Streets, canals, bridges and trees in the street view | CC0 |
| NWB, via `api.pdok.nl` | Street names in the street view, and streets that lost their tram tracks | CC0 |

Height is `b3_h_dak_70p - b3_h_maaiveld`. Demolished, planned and never-built
records are left out.

## Shapes on the map

`public/data/shapes/` holds the walls and roofs of every building (3DBAG, detail
level 2.2) in squares of 250 m, about 70 KB each. Squares lie on the Dutch grid, and
a building is in the square that holds its middle. `pipeline/shapes.py` describes and
writes the format. The page draws all buildings as plain blocks from `overview.bin`.
A square gets its real shapes, windows and outlines once a metre in it is at least one
pixel on the screen (`src/map/detail.ts`), so the amount to load depends on the view
and not on the size of the area. Landmarks keep their real shape from afar.

Corners are rounded to 5 cm. Buildings that 3DBAG has no shape for are
plain blocks. Windows are made up: they are drawn on walls that stand free, in as
many rows as the registered number of floors. The shapes are today's: a building keeps them from the year it
rises, also if its roof was changed later. The buildings in the
squares and in the overview must match `buildings.geojson`, and `npm test` checks that.

## Landmarks

`config/landmarks.json` lists them, the best known first: when names overlap on the
screen, the first one stays. Never add one from memory: put the page that confirms
the facts in `source`. After a change, run `build.py`, `shapes.py` and `street.py`.

- `rank` keeps the map calm: 1 always has its name on the map, 2 and 3 from closer by.
  `FROM_ZOOM` in `src/map/names.ts` sets how close. Keep rank 1 to about one per district.
- Ids just outside the neighbourhood are kept, such as the Westerkerk.
- `year` replaces the year in the register when a source shows it is wrong. Say why
  in `yearNote`, which the card shows.
- `crown` draws the crown on the tower of the Westerkerk, which 3DBAG misses. Its top
  is the known height of 87 m. Its shape is drawn by eye. The rest of the tower is the
  3DBAG shape. Church and tower rise together in 1631; the tower was finished later.

`config/monuments.json` describes the shape of each monument. For the National Monument
the height and the six steps come from the sources, and the places of the steps, the
wall and the lions from the BGT (`voetpad op trap` and `herdenkingsmonument`). The width of
the pillar and the sizes of the wall and the lions are drawn by eye.

## Canals and the city wall

`public/data/canals.geojson` holds each canal as polygons, and
`public/data/city-wall.geojson` the wall of 1613. `public/data/fields.geojson` is the
farmland that the city grew over, in steps (`laidOut`): 1612 for the Jordaan and the
western canals, 1658 for the rest of the ring, 1872 for the Museumplein and 1877 for Noord. `src/map/old-city.ts` draws them. The
fields lie on top of today's streets until their year. The town inside the Singel is
taken as laid out before 1600.

| Property | Notes |
|---|---|
| `kind` | `canal` is still water, `filled` is now land, `moat` is the wider Buitensingel before 1870 |
| `dug` | Year the water appears, or `null` when no source was found. It then always shows |
| `filled`, `filledUntil` | Years the filling-in began and ended, or `null` when it is still water |
| `dugEstimated`, `widthEstimated` | `true` when the year is approximate, or the place and width are worked out |
| `dugSource`, `filledSource` | Key of the source in `config/canals.json` |

All years are in `config/canals.json`, each with its source. Never add one from
memory. Today's water is measured (BGT). No open map of the old water was used, so
these are estimates:

- **Filled-in canals** lie in the middle of the street that replaced them. House
  fronts there are 28 m apart, exactly as along the canals that still exist, whose
  water is 13 m wide, so they get 13 m too. Kannegieter calls the Goudsbloemgracht
  "no more than a ditch". Its 4 m is a guess.
- **Bent canals** of the old town (`bent` in the config) follow the middle between the
  house fronts, up to `front` metres apart. `continues` marks one that goes on from
  water that is still there, such as the Damrak and the Rokin.
- **The Stationseiland** was made in the IJ in 1882–1884. Its outline is measured.
- **The moat** in the south gets its 60 m until 1875. That year is an estimate.
- **The wall** follows the Marnixstraat, 20 m wide and 5 m high. Its bastions,
  mills and gates are left out.
- **The Museumplein** turns from fields to streets in 1872, the year of its oldest row of
  houses today. The source only says that the P.C. Hooftstraat got its name in 1876.
- **Noord** stays a meadow until 1877, when the city border moved to the north bank. Its
  shore is today's: the land won there between 1832 and 1879 is not shown as water.
- **Not there yet:** the wall south and east of the Leidsegracht, the Houtgracht and
  Leprozengracht (Waterlooplein), the Nieuwe Looiersgracht, and the land won in the
  Westerdok.
- **The Doorvaart** crosses the line of the wall, so it appears once the wall is gone.

Sources disagree on the Rozengracht: 1889 or 1890. The council was told on 1 August
1889 that filling would start, and the work was finished in 1895, so it goes slowly
between those years.

## Bridges

`public/data/bridges.json` holds today's bridges in and around the inner city. For
each one, the two sides and the rows of piers are measured (BGT), so a bridge has
as many openings as in reality. The register has no heights, types or building
years. `HEIGHTS` in `src/map/bridges.ts` sets the hump, and every opening is drawn
as an arch, also where the real bridge is flat. A bridge appears with its canal
(`from`), and those over the Singelgracht in 1870 or 1875, when it got its present width.
`src/map/bridges-layer.ts` draws them.

## Trams

`config/trams.json` holds every tram line on the map: its colours, its routes and their
dates, each with a source. Never add one from memory. `pipeline/trams.py` turns it into
`public/data/trams.json`, with a lane for each line next to the others of those years.
`src/map/trams.ts` draws them.

- A route is a list of pieces of track, named after their streets in
  `pipeline/tram_tracks.py`. The neighbours in a list must touch; a test checks that.
- Each piece of a line is a feature of its own, with all the times it looked like that.
  So a change in one street adds little to the file (about 120 kB to load).
- Lanes keep their order from the place where lines part, and get thinner where the
  houses stand close together (`free_width`).
- Changes shorter than a year are left out before 2018. From 2018, detours shorter than
  four months are left out, except in and around the Jordaan. Extra trams on match days
  and congress days are left out too.
- The tracks are today's (BGT), also for lines that are gone. Streets without tracks
  today follow the middle of the street (NWB), such as the Haarlemmerdijk and the
  Weesperstraat.
- For most horse trams the source gives the two ends and the length, not the streets. They
  follow the first electric line between the same ends. Two are left out because the
  streets are not clear: Dam–Rhijnspoor, and the part of the Weesperzijde line to
  Centraal Station. The source dates Dam–Sarphatistraat in 1988, which we read as 1878.
- A line without a colour in the file is grey: horse trams, the tram to Haarlem,
  line 12 before 1977 and years before 1903.
- `square` is for line 7: its colour is blue, but its square has white bands.
- `closed` marks tracks without trams because of works, drawn as a broken line.
- The works on the Rozengracht should end on 28 February 2027. Lines 5, 12, 13, 17
  and 19 then change again, so the file needs an update.

## Ships

A few ships sail on the IJ, the Amstel and some canals, and change with the years.
They set the mood and are not a record of real voyages: routes, numbers and speed are
made up, and the shapes are drawn by eye. The kinds of ship come from the sources in
`config/ships.json`. A year marked `estimated` is a rough choice, not a date from the source.

- `pipeline/ships.py` puts each route in the middle of its canal, and fails when a route
  comes too close to a bank in any year that ships sail there.
- A ship's place follows from the moment in the playback, so ships stand still when time does
  and never make the page draw an extra frame.
- From afar they are drawn larger than real, as far as their water has room. Boats in the
  canals stay low, to fit under the bridges.

## Street view

`public/data/street/` holds the whole map in squares of 100 m, so a visitor
only loads what is near. `pipeline/street.py` writes them and `src/street/cell.ts`
reads them. "Stand here" on a building's card looks for the spot with the best view of that
building (`src/street/viewpoint.ts`). In `config/landmarks.json`, `standAt`
sets that spot by hand and `windows` gives large landmarks tall windows and
`walls` makes one of sandstone.

| Real | Made up |
|---|---|
| Shape, roof, year, floors and use of each building | Windows, doors, bricks and colours, drawn to suit the period |
| Streets, canals, bridges, tree positions and street names, as they are today | Size and shape of the trees |
| Which walls stand free, face a street, or touch a neighbour | The meadow, and the year each part of the city was laid out over it |

Canals that are streets today open up in their own years, from
`public/data/canals.geojson` (`src/street/old-canals.ts`). They have no bridges,
because no source was found, and the city wall is not in the street view. A phone that cannot keep up gets fewer pixels and no
reflections, see `QUALITY` in `src/street/scene.ts`.

## Sound

Every building with a known year has a note. The year sets the pitch range and
the voice, the id picks the note in that range, and the building's volume sets
the loudness. Notes fall on the nearest beat, so they can be up to a tenth of a
second away from their building. In busy years, buildings that rise on the same
beat share notes, and the more buildings the area has, the less each adds. To change the mood, edit `INSTRUMENTS` in
`src/sound/instruments.ts`.

## Launch clip

`npm run clip` films the page into `clip/out/`, tall (4:5) for social media and wide
(16:9) for articles. In 25 seconds the city rises while the camera pulls back to the
whole area, then it dives to the Dam, follows a route through the streets of today and
pulls back again. It films the code and data in this folder, so run it again whenever the
map changes. Words, length, camera, route and the names that show are in `clip/clip.json`.

It draws each frame at its own moment, so a slow computer gives the same smooth clip.
The song is written anew for the shorter playing time, by the same rules as on the page.
In the street each building plays its own note as the camera passes.
Needs ffmpeg, and Playwright with Chromium: `npm install --no-save playwright`, then
`npx playwright install chromium`.

## Building data

A GeoJSON `FeatureCollection` of polygons in longitude/latitude. Each feature has:

| Property | Type | Notes |
|---|---|---|
| `id` | string | BAG `identificatie`, unique. Keep the leading zeros |
| `year` | number or null | `null` when unknown |
| `yearKnown` | boolean | `false` when `year` is `null` |
| `height` | number | Metres above the ground, not above sea level |
| `heightEstimated` | boolean | `true` when the 9 m fallback was used |
| `floors` | number or null | |
| `roof` | string or null | |
| `use` | string[] | |

Years before 1200 or after today are stand-ins (1005, 9999) and count as unknown.

## Ground map

[OpenFreeMap](https://openfreemap.org) "liberty" style, © OpenMapTiles, data from
© OpenStreetMap contributors. If it cannot be loaded, the buildings still work on
a plain background and the page says so.
