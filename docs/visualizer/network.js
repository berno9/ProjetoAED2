/*
 * network.js: JavaScript port of the flight-network algorithms in Menu.cpp.
 *
 * Each function follows the C++ line by line: the same adjacency order (flights.csv
 * order), the same vertex iteration order (the std::unordered_map order the C++ build
 * uses, exported by tools/harness.cpp) and the same quirks. tools/verify.js checks every
 * function against the original program's output.
 *
 * Where the original has a bug, the port keeps it and the comment says so; the UI then
 * shows the corrected value next to it. Functions also take an optional `trace` array
 * that records the BFS level by level so the UI can animate it.
 *
 * Works in the browser (window.Network) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ graph */

  // data: { airports: [[code,name,city,country,lat,lon]], airlines: [[code,name,callsign,country]],
  //         flights: [src,dst,airline, src,dst,airline, ...] (indices, CSV order),
  //         order: [...], orderUndirected: [...] }
  function buildGraph(data) {
    const n = data.airports.length;
    const adj = Array.from({ length: n }, () => []);
    const f = data.flights;
    for (let i = 0; i < f.length; i += 3) adj[f[i]].push({ to: f[i + 1], al: f[i + 2] });
    const byCode = new Map();
    data.airports.forEach((a, i) => byCode.set(a[0], i));
    const airlineByKey = new Map(); // code or name -> index (Menu::existAirline accepts both)
    data.airlines.forEach((a, i) => { airlineByKey.set(a[0], i); airlineByKey.set(a[1], i); });
    const cities = new Set(data.airports.map(a => a[2]));
    return {
      n, adj, byCode, airlineByKey, cities,
      airports: data.airports,
      airlines: data.airlines,
      order: data.order.map(c => byCode.get(c)),
      orderUndirected: data.orderUndirected.map(c => byCode.get(c)),
    };
  }

  const code = (G, i) => G.airports[i][0];
  const name = (G, i) => G.airports[i][1];
  const city = (G, i) => G.airports[i][2];
  const country = (G, i) => G.airports[i][3];
  const lat = (G, i) => G.airports[i][4];
  const lon = (G, i) => G.airports[i][5];

  /* ------------------------------------------------------- 3i - 3iv: counts */

  function numberOfFlights(G) {
    let c = 0;
    for (const v of G.order) c += G.adj[v].length;
    return c;
  }

  // Menu::nFlightAirlineInAirport: departures and distinct airlines (set<Airline> compares codes).
  function departures(G, v) {
    const airlines = new Set(G.adj[v].map(e => e.al));
    return { flights: G.adj[v].length, airlines: airlines.size };
  }

  // Menu::airportToCountries
  function airportToCountries(G, v) {
    const m = new Map();
    for (const e of G.adj[v]) { const k = country(G, e.to); m.set(k, (m.get(k) || 0) + 1); }
    return m;
  }

  // Menu::cityToCountries
  function cityToCountries(G, c) {
    const m = new Map();
    for (const v of G.order) {
      if (city(G, v) !== c) continue;
      for (const e of G.adj[v]) { const k = country(G, e.to); m.set(k, (m.get(k) || 0) + 1); }
    }
    return m;
  }

  // Menu::nFlightPerCityOne: departures from every airport in the city.
  function flightsPerCity(G, c) {
    let n = 0;
    for (const v of G.order) if (city(G, v) === c) n += G.adj[v].length;
    return n;
  }

  // Menu::nFlightPerAirlineOne: the airline may be given by code or by name.
  function flightsPerAirline(G, key) {
    let n = 0;
    for (const v of G.order) {
      for (const e of G.adj[v]) {
        const a = G.airlines[e.al];
        if (key === a[0] || key === a[1]) n++;
      }
    }
    return n;
  }

  /* ---------------------------------------------- 3v: all reachable destinations */

  // Menu::nDestinationsAirports / Cities / Countries in one pass.
  // airports: code -> level (1 = direct), excluding the source.
  // cities, countries: key -> first level at which a vertex with that key is popped
  // (level 0 = the source's own city / country, as in the C++).
  function destinations(G, src) {
    const visited = new Uint8Array(G.n);
    const airports = new Map(), cities = new Map(), countries = new Map();
    let q = [src], c = 0;
    visited[src] = 1;
    while (q.length) {
      const q2 = [];
      for (const v of q) {
        if (!cities.has(city(G, v))) cities.set(city(G, v), c);
        if (!countries.has(country(G, v))) countries.set(country(G, v), c);
        for (const e of G.adj[v]) {
          const w = e.to;
          if (!visited[w]) {
            if (!airports.has(code(G, w))) airports.set(code(G, w), c + 1);
            q2.push(w);
            visited[w] = 1;
          }
        }
      }
      c++;
      q = q2;
    }
    return { airports, cities, countries };
  }

  /* ------------------------------------------- 3vi: reachable with X stopovers */

  // Menu::nReachableDestinations{Airports,Cities,Countries}(airport, k), where the menu
  // passes k = stopovers + 1. The source is NOT marked visited, so it is counted if a
  // round trip gets back to it, exactly as in the C++.
  // Returns { airports: Map code->count, cities: Map city->count,
  //           countriesOriginal: Map (the C++ keys this one by city too: a bug),
  //           countries: Set (corrected), levels: [[{v, from}]] }
  function reachable(G, src, k) {
    const visited = new Uint8Array(G.n);
    const airports = new Map(), cities = new Map(), countries = new Set();
    const levels = [];
    let temp = [src];
    while (temp.length && k > 0) {
      const temp2 = [], lvl = [];
      for (const v of temp) {
        for (const e of G.adj[v]) {
          const w = e.to;
          if (!visited[w]) {
            temp2.push(w);
            lvl.push({ v: w, from: v, al: e.al });
            airports.set(code(G, w), (airports.get(code(G, w)) || 0) + 1);
            cities.set(city(G, w), (cities.get(city(G, w)) || 0) + 1);
            countries.add(country(G, w));
            visited[w] = 1;
          }
        }
      }
      levels.push(lvl);
      k--;
      temp = temp2;
    }
    return { airports, cities, countriesOriginal: cities, countries, levels };
  }

  /* ------------------------------------------------------- 3vii: maximum trip */

  // helpTrip: BFS from v; returns the names in the last non-empty level (sorted, as a
  // std::map<string,int>) and that level's number.
  function helpTrip(G, s, visited) {
    visited.fill(0);
    let temp = [s], c = 0, res = null;
    while (temp.length) {
      const temp2 = [];
      const names = [];
      for (const v of temp) {
        for (const e of G.adj[v]) {
          if (!visited[e.to]) { temp2.push(e.to); visited[e.to] = 1; }
        }
        names.push(name(G, v));
      }
      res = { names, level: c };
      c++;
      temp = temp2;
    }
    const uniq = [...new Set(res.names)].sort(byteCompare);
    return { names: uniq, level: res.level };
  }

  // Menu::maxTrip: the largest eccentricity over all airports and every (source, destination)
  // name pair that achieves it, in the C++ iteration order.
  function maxTrip(G) {
    const visited = new Uint8Array(G.n);
    let stops = 0, pairs = [];
    for (const v of G.order) {
      const r = helpTrip(G, v, visited);
      if (r.level === stops) {
        for (const k of r.names) pairs.push([name(G, v), k]);
      } else if (r.level > stops) {
        pairs = [];
        stops = r.level;
        for (const k of r.names) pairs.push([name(G, v), k]);
      }
    }
    return { stops, pairs };
  }

  /* ---------------------------------------------- 3viii: busiest airports */

  // Menu::nGreatestAirTrafficCapacity: in-degree + out-degree, highest first.
  // (std::sort is not stable; ties are broken here by the C++ iteration order.)
  function topTraffic(G, k) {
    const indeg = new Int32Array(G.n);
    for (const v of G.order) for (const e of G.adj[v]) indeg[e.to]++;
    const all = G.order.map((v, i) => ({ v, deg: indeg[v] + G.adj[v].length, i }));
    all.sort((a, b) => b.deg - a.deg || a.i - b.i);
    return all.slice(0, k).map(x => ({ v: x.v, code: code(G, x.v), degree: x.deg }));
  }

  /* ---------------------------------------------- 3ix: essential airports */

  // Menu::essentialAirports + dfs_art, unchanged: the flights are copied into an
  // undirected graph and a Tarjan-style DFS marks v when a child's low >= num(v).
  // The original differs from textbook articulation points in two ways, kept here:
  // the DFS index starts at 0 (so the first root still looks "unvisited") and a root
  // is marked whenever it has a child, not only with two or more children.
  function essentialAirports(G) {
    const kadj = Array.from({ length: G.n }, () => []);
    for (const v of G.order) {
      for (const e of G.adj[v]) { kadj[v].push(e.to); kadj[e.to].push(v); }
    }
    const num = new Int32Array(G.n), low = new Int32Array(G.n);
    const processing = new Uint8Array(G.n);
    const res = new Set();
    let index = 0;
    function dfsArt(v) {
      num[v] = index; low[v] = index; index++;
      processing[v] = 1;
      for (const nb of kadj[v]) {
        if (num[nb] === 0) {
          dfsArt(nb);
          low[v] = Math.min(low[v], low[nb]);
          if (low[nb] >= num[v]) res.add(code(G, v));
        } else if (processing[nb]) {
          low[v] = Math.min(low[v], num[nb]);
        }
      }
      processing[v] = 0;
    }
    for (const v of G.orderUndirected) if (num[v] === 0) dfsArt(v);
    return res;
  }

  // Textbook articulation points (Hopcroft-Tarjan) of the same undirected graph, used by
  // the UI to show how far the original result is from the standard definition.
  function articulationPoints(G) {
    const nb = Array.from({ length: G.n }, () => new Set());
    for (let v = 0; v < G.n; v++) for (const e of G.adj[v]) { nb[v].add(e.to); nb[e.to].add(v); }
    const disc = new Int32Array(G.n).fill(-1), low = new Int32Array(G.n);
    const res = new Set();
    let t = 0;
    for (let r = 0; r < G.n; r++) {
      if (disc[r] !== -1) continue;
      // iterative DFS to stay clear of recursion limits
      const stack = [[r, -1, [...nb[r]], 0]];
      disc[r] = low[r] = t++;
      let rootChildren = 0;
      while (stack.length) {
        const top = stack[stack.length - 1];
        const [v, parent, list] = top;
        if (top[3] < list.length) {
          const w = list[top[3]++];
          if (disc[w] === -1) {
            disc[w] = low[w] = t++;
            if (v === r) rootChildren++;
            stack.push([w, v, [...nb[w]], 0]);
          } else if (w !== parent) {
            low[v] = Math.min(low[v], disc[w]);
          }
        } else {
          stack.pop();
          if (parent !== -1) {
            low[parent] = Math.min(low[parent], low[v]);
            if (parent !== r && low[v] >= disc[parent]) res.add(code(G, parent));
          }
        }
      }
      if (rootChildren > 1) res.add(code(G, r));
    }
    return res;
  }

  /* -------------------------------------------------- 4 and 5: best flight */

  // haversineDistance from Menu.cpp (miles).
  function haversine(lat1, lat2, long1, long2) {
    const PI = 4.0 * Math.atan(1.0);
    const dlat1 = lat1 * (PI / 180), dlong1 = long1 * (PI / 180);
    const dlat2 = lat2 * (PI / 180), dlong2 = long2 * (PI / 180);
    const dLong = dlong1 - dlong2, dLat = dlat1 - dlat2;
    const aHarv = Math.pow(Math.sin(dLat / 2.0), 2.0) + Math.cos(dlat1) * Math.cos(dlat2) * Math.pow(Math.sin(dLong / 2), 2);
    const cHarv = 2 * Math.atan2(Math.sqrt(aHarv), Math.sqrt(1.0 - aHarv));
    return 3963.19 * cHarv;
  }

  // Edge filter of the *WF functions: an empty list allows everything, otherwise the
  // flight's airline must be in the list, by code or by name.
  function airlineFilter(G, list) {
    if (!list || !list.length) return null;
    const allowed = new Uint8Array(G.airlines.length);
    G.airlines.forEach((a, i) => { if (list.includes(a[0]) || list.includes(a[1])) allowed[i] = 1; });
    return allowed;
  }

  // The level-by-level BFS shared by AirportToAirport(WF) and ListAirportToListAirport(WF).
  // Every vertex keeps the itinerary it was last reached with; an itinerary is recorded each
  // time a target is reached, and the search stops at the end of the first level that
  // reached one, so every result has the minimum number of flights.
  //   sources: initial queue; markSource: AirportToAirport marks its single source visited
  //   up front, the List version does not; isTarget(w): the target test.
  function levelSearch(G, sources, isTarget, markSource, filter, trace) {
    const visited = new Uint8Array(G.n);
    const flights = new Array(G.n).fill(null);
    const inQ = new Int32Array(G.n), inQ2 = new Uint8Array(G.n);
    const res = [];
    let q = sources.slice(), head = 0;
    for (const v of q) inQ[v]++;
    if (markSource) visited[q[0]] = 1;
    let q2 = [];
    let isFound = false;
    let lvl = trace ? [] : null;
    while (head < q.length) {
      const v = q[head++];
      inQ[v]--;
      for (const e of G.adj[v]) {
        const w = e.to;
        if (!visited[w] && !inQ[w] && (!filter || filter[e.al])) {
          const prev = w === v ? [] : (flights[v] || []); // C++ clears w's list before copying v's
          flights[w] = prev.concat([[v, w, e.al]]);
          if (lvl) lvl.push([v, w]);
          if (isTarget(w)) { isFound = true; res.push(flights[w]); }
          if (!inQ2[w]) { q2.push(w); inQ2[w] = 1; }
        }
      }
      visited[v] = 1;
      if (head === q.length) {
        if (trace) { trace.push(lvl); lvl = []; }
        if (isFound) break;
        q = q2; head = 0;
        for (const x of q) { inQ[x]++; inQ2[x] = 0; }
        q2 = [];
      }
    }
    return res;
  }

  // Airports nearest to a point: all ties, in iteration order (INT16_MAX start as in the C++).
  function nearest(G, la, lo) {
    let min = 32767, out = [];
    for (const v of G.order) {
      const d = haversine(la, lat(G, v), lo, lon(G, v));
      if (d === min) out.push(v);
      else if (d < min) { min = d; out = [v]; }
    }
    return out;
  }
  const inCity = (G, c) => G.order.filter(v => city(G, v) === c);

  // One entry point per Menu function; endpoints are
  //   { type: 'airport', v } | { type: 'city', city } | { type: 'geo', lat, lon }
  function bestFlights(G, from, to, airlines, trace) {
    const filter = airlineFilter(G, airlines);
    let sources, targets;
    if (from.type === 'airport' && to.type === 'airport') {
      // Menu::AirportToAirport / AirportToAirportWF
      return levelSearch(G, [from.v], w => w === to.v, true, filter, trace);
    }
    if (from.type === 'city' && to.type === 'geo') {
      // Menu::CityToGeoCordinates: pushes tied nearest airports into the *source* queue
      // (a bug, kept: ties never happen with this dataset).
      sources = []; targets = [];
      let min = 32767;
      for (const v of G.order) {
        if (city(G, v) === from.city) sources.push(v);
        const d = haversine(to.lat, lat(G, v), to.lon, lon(G, v));
        if (d === min) sources.push(v);
        else if (d < min) { min = d; targets = [v]; }
      }
    } else {
      sources = from.type === 'airport' ? [from.v] : from.type === 'city' ? inCity(G, from.city) : nearest(G, from.lat, from.lon);
      targets = to.type === 'airport' ? [to.v] : to.type === 'city' ? inCity(G, to.city) : nearest(G, to.lat, to.lon);
    }
    const t = new Uint8Array(G.n);
    for (const v of targets) t[v] = 1;
    return levelSearch(G, sources, w => t[w] === 1, false, filter, trace);
  }

  // Menu::minimizeAirlines: keep only the itineraries that use the fewest distinct airlines.
  function minimizeAirlines(G, res) {
    const count = p => new Set(p.map(f => G.airlines[f[2]][1])).size;
    const min = Math.min(32767, ...res.map(count));
    return res.filter(p => count(p) <= min);
  }

  // Same-route arcs for drawing: the source/target airports a search started from/aimed at.
  function endpoints(G, ep) {
    if (ep.type === 'airport') return [ep.v];
    if (ep.type === 'city') return inCity(G, ep.city);
    return nearest(G, ep.lat, ep.lon);
  }

  /* ------------------------------------------------------------- helpers */

  // std::string comparison (byte order); the data is ASCII, so code-unit order matches.
  function byteCompare(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  // A shortest route (by flights) between two airports, for drawing a max-trip pair.
  // Not part of the original program, which only prints the pair.
  function shortestRoute(G, s, t) {
    const prev = new Int32Array(G.n).fill(-1), via = new Int32Array(G.n);
    prev[s] = s;
    const q = [s];
    for (let h = 0; h < q.length; h++) {
      const v = q[h];
      if (v === t) break;
      for (const e of G.adj[v]) if (prev[e.to] === -1) { prev[e.to] = v; via[e.to] = e.al; q.push(e.to); }
    }
    if (prev[t] === -1) return null;
    const path = [];
    for (let v = t; v !== s; v = prev[v]) path.unshift([prev[v], v, via[v]]);
    return path;
  }

  const api = {
    buildGraph, numberOfFlights, departures, airportToCountries, cityToCountries,
    flightsPerCity, flightsPerAirline, destinations, reachable, maxTrip, topTraffic,
    essentialAirports, articulationPoints, haversine, bestFlights, minimizeAirlines,
    endpoints, shortestRoute, nearest,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Network = api;
})(typeof window !== 'undefined' ? window : globalThis);
