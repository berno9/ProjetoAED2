# Flight Network Analysis

**Graph algorithms on a world air-transport network of 3,019 airports and 63,832 flights: what you can reach from an airport, the minimum-stop routes between any two places, the busiest hubs, the airports the network can't do without, and its diameter.**

<p align="center">
  <img src="docs/media/hero.gif" width="800" alt="A breadth-first search spreading from Porto across the world map one flight at a time, then every minimum-stop itinerary from Porto to Sydney drawn in gold">
</p>

## About

A C++ command-line tool that loads a global flight dataset into a directed graph (airports as vertices, flights as edges labelled with their airline) and answers questions about it from a terminal menu, using BFS, DFS and a Tarjan-style articulation-point search.

- **Context:** Project 2 for *Algoritmos e Estruturas de Dados* (Algorithms and Data Structures), L.EIC, FEUP, 2023/24 (December 2023 to January 2024)
- **Team:** three students ([credits](#credits))
- **Dataset:** the course's OpenFlights-style CSVs, in [`data/`](data/): 3,019 airports with coordinates, 444 airlines, 63,832 flights (35,480 distinct routes)

The original deliverable is the terminal program, with its interface in Portuguese. The **interactive world-map visualizer** in the GIF above was added in 2026 for my portfolio. It ports the C++ algorithms to JavaScript line by line and is checked against the original program's output.

## Features

The menu (`Consultar:`) offers ten queries:

| # | Query | How |
|---|-------|-----|
| 1 | Number of airports and flights | vertex and edge counts |
| 2 | Departures from an airport and how many airlines operate them | adjacency list + set of airlines |
| 3 | Flights per city or per airline (one or all) | scan of all edges |
| 4 | Distinct destination countries from an airport or a city | adjacency scan |
| 5 | All destinations reachable from an airport (airports, cities, countries) | level-by-level BFS |
| 6 | Destinations reachable with at most *X* stopovers | BFS cut off after *X* + 1 levels |
| 7 | Trip with the most stopovers: the network's diameter | one BFS per airport, keeps the deepest level |
| 8 | Top-*k* airports by air traffic | in-degree + out-degree, sorted |
| 9 | Essential airports, whose removal disconnects part of the network | articulation points (DFS with `num`/`low`) on an undirected copy |
| 10 | **Best flight option** between two airports, cities or geographic coordinates | minimum-stop BFS that returns *every* itinerary with the fewest flights |

Option 10 accepts each endpoint as an airport (code or name), a city, or latitude/longitude (resolved to the nearest airport with the Haversine distance). It can also **restrict the search to chosen airlines** and **keep only the itineraries that use the fewest different airlines**.

### Interactive visualizer

Open [`docs/visualizer/index.html`](docs/visualizer/index.html) in a browser. There's no build step or server needed.

- **Reach:** pick an airport (type it or click it on the map) and watch the BFS spread flight by flight. A table shows how many airports, cities and countries are reachable with 0–4 stopovers (options 2, 4, 5 and 6).
- **Best flight:** choose airports, cities or any point on the map as endpoints, add an airline filter, and see the BFS frontier grow until it reaches the destination. Every minimum-stop itinerary is then drawn on the map and listed with its airlines and distance (option 10). Presets include Porto → Sydney, Madeira → Honolulu and a few that show the original's quirks.
- **Network:** the busiest airports as proportional circles (option 8), the 315 essential airports (option 9), and the 18 airport pairs that need the full 12 flights, with one such route drawn on the map (option 7).

A 33-second screen recording is in [`docs/media/clips/visualizer-demo.mp4`](docs/media/clips/visualizer-demo.mp4).

## Gallery

<table>
  <tr>
    <td><img src="docs/media/screenshots/01-reach.png" alt="Reach: BFS from Porto, coloured by number of flights, with cumulative counts"></td>
    <td><img src="docs/media/screenshots/02-best-flight.png" alt="Best flight: the 61 three-flight itineraries from Porto to Sydney"></td>
  </tr>
  <tr>
    <td align="center"><sub>BFS from Porto: 61 airports direct, 743 within 2 flights, 2,252 within 3</sub></td>
    <td align="center"><sub>Porto → Sydney: 61 itineraries, all with 3 flights</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/screenshots/03-city-name-quirk.png" alt="Porto to the city Sydney ends in Sydney, Nova Scotia"></td>
    <td><img src="docs/media/screenshots/06-longest-trip.png" alt="The 12-flight route from Thargomindah, Australia, to Hopedale, Canada"></td>
  </tr>
  <tr>
    <td align="center"><sub>City search matches names only: "Sydney" reaches Sydney, Nova Scotia first</sub></td>
    <td align="center"><sub>Diameter: Thargomindah (AU) → Hopedale (CA) needs 12 flights</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/screenshots/04-busiest.png" alt="Top 20 airports by departures plus arrivals"></td>
    <td><img src="docs/media/screenshots/05-essential.png" alt="The 315 essential airports in red"></td>
  </tr>
  <tr>
    <td align="center"><sub>Busiest airports: ATL (1,814), ORD, PEK, LHR, CDG</sub></td>
    <td align="center"><sub>315 essential airports (articulation points)</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/screenshots/07-terminal-menu.png" alt="The original terminal main menu"></td>
    <td><img src="docs/media/screenshots/08-terminal-best-flight.png" alt="Terminal output of the best flight query from OPO to SYD"></td>
  </tr>
  <tr>
    <td align="center"><sub>The original terminal menu</sub></td>
    <td align="center"><sub>Option 10, OPO → SYD with fewest airlines (output trimmed)</sub></td>
  </tr>
</table>

## Tech stack and technical highlights

**C++17**, CMake, the course's `Graph<T>` template (extended), Doxygen comments. The visualizer is vanilla **JavaScript + Canvas** with no dependencies, plus Natural Earth coastlines.

- **Every best itinerary, not just one.** Option 10 runs a level-by-level BFS. Each vertex carries the itinerary it was reached with, an itinerary is recorded every time the frontier hits a target, and the search stops at the end of the first level that reached one. So the result is every route with the minimum number of flights. For Porto → Sydney that's 61 options; the fewest-airlines filter narrows them to 10.
- **One search for nine kinds of query.** Airport, city and coordinate endpoints all reduce to the same multi-source, multi-target BFS (`ListAirportToListAirport`). Coordinates become the nearest airport by Haversine distance, and the airline allow-list is a filter on edges.
- **Network-wide statistics.** The diameter takes one BFS from each of the 3,019 airports, about 0.6 s in the JS port: 12 flights, between 18 airport pairs. Essential airports come from a `num`/`low` DFS over an undirected copy of the graph.
- **A verified port for the visualizer.** `docs/visualizer/network.js` reproduces `Menu.cpp` exactly, including the order in which the C++ program walks its `std::unordered_map`, which decides tie-breaks in city searches and DFS roots. `tools/harness.cpp` links the original `Menu.cpp` and prints its results for a fixed set of queries, and `tools/verify.js` checks the port against them: **105/105 checks**, every itinerary of every route query included.

### Quirks of the original, kept and explained

The visualizer reproduces these on purpose and labels them in the UI:

- **City names are ambiguous.** Cities are matched by name only, so "Porto → Sydney" (city to city) returns a 2-flight trip to **Sydney, Nova Scotia** (YQY) before Sydney, Australia (3 flights).
- **One extra essential airport.** The DFS marks a tree root whenever it has a child, not only with two or more. It reports 315 essential airports where the textbook algorithm gives 314; the one extra is AVN, the root of its first DFS tree.
- **"Countries" in option 6 counts cities.** The countries variant is keyed by city. The visualizer shows the real country count next to it.
- **Option 6 may count the origin.** A round trip back to the origin counts it as a destination, because the BFS doesn't mark the origin as visited.

## Project structure

<p align="center"><img src="docs/media/diagrams/architecture.png" width="760" alt="Architecture: data CSVs → main.cpp loaders → Graph&lt;Airport&gt; → Menu with the ten queries; web visualizer port with data.js, network.js, app.js and the verification tools"></p>

```
├── main.cpp            # CSV loaders, builds Graph<Airport>, starts the menu
├── Graph.h             # Graph<T> / Vertex / Edge (course template, extended)
├── Airport.* Airline.* Flight.*   # model classes
├── Menu.h / Menu.cpp   # terminal menus and all ten queries
├── data/               # airports.csv, airlines.csv, flights.csv
└── docs/
    ├── visualizer/     # web visualizer: network.js (port), app.js (UI), data.js (generated), tools/
    ├── media/          # README and portfolio media
    └── project.json    # portfolio metadata
```

## Build and run

Requires CMake ≥ 3.24 and a C++17 compiler. Tested on macOS with Apple clang. Run the program **from the repository root**, since it reads `data/*.csv` relative to the working directory:

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/ProjetoAED5
```

Type the option number, then the airport code or name (e.g. `OPO` or `Charles De Gaulle`), the city name or the coordinates when asked. `0` goes back.

The team built and ran it in CLion on Windows. Getting it to build and run on macOS and Linux needed a few small fixes in 2026; the algorithms are unchanged.
- `Menu.h` included the GCC-only `<bits/stdc++.h>`, now replaced with the standard headers.
- The menus mix `std::cin >>` with `std::getline` and relied on Windows-only `std::cin.sync()` behaviour to drop the leftover newline. A `std::cin.ignore(...)` after each `>>` fixes this; without it, option 10 crashed on `stoi("")`.
- The padding helper `addspasces` compared `nr - str.size()` as unsigned, so any name longer than its column made the program try to print about 10¹⁹ spaces.
- The datasets had only ever been committed inside `cmake-build-debug/`. They're now in `data/`.

### Visualizer

Open `docs/visualizer/index.html` directly, or serve the folder (`python3 -m http.server -d docs/visualizer`). To rebuild the data bundle or re-run the checks (Node.js required):

```bash
node docs/visualizer/tools/build-data.js   # data/*.csv + tools/expected.json → docs/visualizer/data.js
node docs/visualizer/tools/verify.js       # compare network.js with the C++ results

# regenerate tools/expected.json from the original C++ code
clang++ -std=c++17 -O2 -Dmain=app_main -c main.cpp -o /tmp/main.o
clang++ -std=c++17 -O2 -I. docs/visualizer/tools/harness.cpp /tmp/main.o \
    Menu.cpp Airport.cpp Airline.cpp Flight.cpp -o /tmp/harness
/tmp/harness > docs/visualizer/tools/expected.json
```

Add `?capture` to the URL to stop the real-time loop and step the animation with `window.viz.tick(ms)`. The README media were recorded this way. Add `&clean` to hide the side panel.

## Credits

| Member | Role |
|--------|------|
| **Alexandre Costa** (me) | Airport graph construction and CSV loading, BFS queries (destinations, reachable within *X* stopovers, network diameter), the best-flight search (option 10) with its airport / city / coordinate variants, airline filter, fewest-airlines option and menus, Haversine nearest-airport lookup, the performance pass and final integration. Later (2026): the web visualizer, its verification harness, and the macOS/Linux fixes. |
| Bárbara Vilar Ribeiro | Terminal interfaces for queries 1–6: menus, input handling, result screens |
| Bernardo Costa ([@berno9](https://github.com/berno9)) | Project skeleton (model classes, `Graph<T>` template, first menu), first versions of top-*k* traffic and essential airports, Doxygen documentation |

The coastlines are from [Natural Earth](https://www.naturalearthdata.com/) (public domain).

## Links

- **Repository:** <https://github.com/berno9/ProjetoAED2>
- **Visualizer demo clip:** [`docs/media/clips/visualizer-demo.mp4`](docs/media/clips/visualizer-demo.mp4)
- **Visualizer:** [`docs/visualizer/index.html`](docs/visualizer/index.html) (runs locally, no server needed)
