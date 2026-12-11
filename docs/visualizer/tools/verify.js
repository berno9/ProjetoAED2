#!/usr/bin/env node
/*
 * Checks that network.js reproduces the original C++ program's output.
 * Expected values come from tools/expected.json, printed by tools/harness.cpp linked
 * against the original Menu.cpp.
 *   node docs/visualizer/tools/verify.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const N = require('../network.js');

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'data.js'), 'utf8'), ctx);
const data = ctx.window.NETWORK;
const E = JSON.parse(fs.readFileSync(path.join(__dirname, 'expected.json'), 'utf8'));
const G = N.buildGraph(data);
const V = c => G.byCode.get(c);

let failures = 0, checks = 0;
function check(label, actual, expected) {
  checks++;
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { console.log(`ok   ${label}`); return; }
  failures++;
  const clip = s => (s.length > 300 ? s.slice(0, 300) + '…' : s);
  console.log(`FAIL ${label}\n     got      ${clip(a)}\n     expected ${clip(e)}`);
}
const sortedKeys = m => [...m.keys()].sort();
const obj = m => Object.fromEntries([...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));

check('3i airports', G.n, E.airports);
check('3i flights', N.numberOfFlights(G), E.flights);

for (const [c, x] of Object.entries(E.perAirport)) {
  const v = V(c);
  const d = N.departures(G, v);
  check(`3ii ${c} departures/airlines`, [d.flights, d.airlines], [x.departures, x.airlines]);
  check(`3iv ${c} destination countries`, sortedKeys(N.airportToCountries(G, v)), x.countries);
  const dest = N.destinations(G, v);
  check(`3v ${c} reachable airports`, dest.airports.size, x.destAirports);
  check(`3v ${c} cities by level`, obj(dest.cities), x.destCities);
  check(`3v ${c} countries by level`, obj(dest.countries), x.destCountries);
  for (let s = 1; s <= 4; s++) {
    const r = N.reachable(G, v, s);
    check(`3vi ${c} k=${s} airports/cities/countries(original)`,
      [r.airports.size, r.cities.size, r.countriesOriginal.size], x[`reach${s}`]);
  }
}
check('3iv Porto countries', sortedKeys(N.cityToCountries(G, 'Porto')), E.cityCountries.Porto);
check('3iv London countries', N.cityToCountries(G, 'London').size, E.cityCountries.London);
check('3iii flights per city', { London: N.flightsPerCity(G, 'London'), Paris: N.flightsPerCity(G, 'Paris') }, E.flightsPerCity);
check('3iii flights per airline', { TAP: N.flightsPerAirline(G, 'TAP'), RYR: N.flightsPerAirline(G, 'RYR') }, E.flightsPerAirline);

const mt = N.maxTrip(G);
check('3vii max trip', mt, E.maxTrip);
check('3vii data.js copy', data.maxTrip, E.maxTrip);

// std::sort is unstable: compare degrees in order, and the airports wherever the degree is not tied.
const top = N.topTraffic(G, 20);
check('3viii top-20 degrees', top.map(t => t.degree), E.topTraffic.map(t => t[1]));
const degCount = new Map();
for (const t of E.topTraffic) degCount.set(t[1], (degCount.get(t[1]) || 0) + 1);
check('3viii top-20 airports (untied)',
  top.filter(t => degCount.get(t.degree) === 1).map(t => t.code),
  E.topTraffic.filter(t => degCount.get(t[1]) === 1).map(t => t[0]));

check('3ix essential airports', [...N.essentialAirports(G)].sort(), E.essential);

const fmt = res => res.map(p => p.map(f => `${G.airports[f[0]][0]}|${G.airlines[f[2]][1]}|${G.airports[f[1]][0]}`));
const A = c => ({ type: 'airport', v: V(c) });
const C = c => ({ type: 'city', city: c });
const P = (la, lo) => ({ type: 'geo', lat: la, lon: lo });
const queries = {
  'OPO>SYD': [A('OPO'), A('SYD')],
  'OPO>GKA': [A('OPO'), A('GKA')],
  'FNC>HNL': [A('FNC'), A('HNL')],
  'OPO>SYD only TAP,UAL,Qantas': [A('OPO'), A('SYD'), ['TAP', 'UAL', 'Qantas']],
  'OPO>city London': [A('OPO'), C('London')],
  'city Porto>city Sydney': [C('Porto'), C('Sydney')],
  'city Lisbon>city Tokyo': [C('Lisbon'), C('Tokyo')],
  'city Paris>JFK only AFR,DAL': [C('Paris'), A('JFK'), ['AFR', 'DAL']],
  'geo 41.15,-8.61>geo -33.87,151.21': [P(41.15, -8.61), P(-33.87, 151.21)],
  'geo 64.13,-21.9>city Cape Town': [P(64.13, -21.9), C('Cape Town')],
  'OPO>geo 35.68,139.69': [A('OPO'), P(35.68, 139.69)],
};
for (const [k, [from, to, al]] of Object.entries(queries)) {
  check(`4/5 ${k}`, fmt(N.bestFlights(G, from, to, al || [])), E.routes[k]);
}
check('5 OPO>SYD minimized', fmt(N.minimizeAirlines(G, N.bestFlights(G, A('OPO'), A('SYD'), []))), E.routes['OPO>SYD minimized']);
check('5 city Lisbon>city Tokyo minimized',
  fmt(N.minimizeAirlines(G, N.bestFlights(G, C('Lisbon'), C('Tokyo'), []))), E.routes['city Lisbon>city Tokyo minimized']);

console.log(`\n${checks - failures}/${checks} checks passed`);
const ap = N.articulationPoints(G), ess = N.essentialAirports(G);
const onlyOrig = [...ess].filter(c => !ap.has(c)), onlyStd = [...ap].filter(c => !ess.has(c));
console.log(`(info) textbook articulation points: ${ap.size}; original: ${ess.size}; ` +
  `only in original: ${onlyOrig.length} ${onlyOrig.slice(0, 8).join(' ')}; only textbook: ${onlyStd.length} ${onlyStd.slice(0, 8).join(' ')}`);
process.exit(failures ? 1 : 0);
