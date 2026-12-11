// Ground-truth harness for the web visualizer.
//
// Links against the original program (main.cpp is compiled with -Dmain=app_main so its
// CSV loaders can be reused) and prints, as JSON, the results of the original Menu
// functions for a fixed set of queries. tools/verify.js checks the JavaScript port
// (docs/visualizer/network.js) against this output.
//
// It also prints the order in which the C++ program iterates its vertices
// (std::unordered_map order). Some results depend on it: multi-airport searches seed
// the BFS in that order, and the essential-airports DFS starts its trees in that order.
// The order is specific to the standard library; this file was generated with Apple
// clang / libc++.
//
// Build and run from the repository root (see "Visualizer" in the main README):
//   clang++ -std=c++17 -O2 -Dmain=app_main -c main.cpp -o /tmp/main.o
//   clang++ -std=c++17 -O2 -I. docs/visualizer/tools/harness.cpp /tmp/main.o \
//       Menu.cpp Airport.cpp Airline.cpp Flight.cpp -o /tmp/harness
//   /tmp/harness > docs/visualizer/tools/expected.json

#include "Menu.h"

void loadAirports(Graph<Airport> &, unordered_map<std::string, std::string> &, unordered_set<std::string> &);
void loadAirlines(unordered_map<std::string, Airline> &, unordered_set<std::string> &, unordered_set<std::string> &);
void loadFlights(vector<Flight> &);
void loadFlightsToEdges(Graph<Airport> &, const vector<Flight> &, const unordered_map<std::string, Airline> &);

static std::string q(const std::string &s) {
    std::string r = "\"";
    for (char c : s) {
        if (c == '"' || c == '\\') r += '\\';
        r += c;
    }
    return r + "\"";
}

static std::string paths(vector<vector<Flight>> res) {
    std::string out = "[";
    for (size_t i = 0; i < res.size(); i++) {
        out += (i ? ",[" : "[");
        for (size_t j = 0; j < res[i].size(); j++) {
            Flight f = res[i][j];
            out += (j ? "," : "") + q(f.getSource() + "|" + f.getAirlineFromFlight() + "|" + f.getTarget());
        }
        out += "]";
    }
    return out + "]";
}

template <class M>
static std::string keys(const M &m) {
    std::string out = "[";
    bool first = true;
    for (auto &p : m) {
        out += (first ? "" : ",") + q(p.first);
        first = false;
    }
    return out + "]";
}

static std::string keys(const set<std::string> &s) {
    std::string out = "[";
    bool first = true;
    for (auto &k : s) {
        out += (first ? "" : ",") + q(k);
        first = false;
    }
    return out + "]";
}

template <class M>
static std::string levels(const M &m) {  // {key: level}
    std::string out = "{";
    bool first = true;
    for (auto &p : m) {
        out += (first ? "" : ",") + q(p.first) + ":" + std::to_string(p.second);
        first = false;
    }
    return out + "}";
}

int main() {
    Graph<Airport> g;
    unordered_map<std::string, Airline> airlines;
    unordered_map<std::string, std::string> nameToCode;
    unordered_set<std::string> cities, airlineNames, airlineCodes;
    vector<Flight> flights;
    loadAirports(g, nameToCode, cities);
    loadAirlines(airlines, airlineNames, airlineCodes);
    loadFlights(flights);
    loadFlightsToEdges(g, flights, airlines);
    Menu m(&g, nameToCode, cities, airlineNames, airlineCodes);
    auto V = [&](const std::string &c) { return g.findVertexByCode(c); };

    std::cout << "{\n";

    // Vertex iteration order of the program, and of the undirected copy built by essentialAirports().
    std::string order = "[";
    Graph<Airport> k;
    bool first = true;
    for (auto v : g.getVertexSet()) {
        order += (first ? "" : ",") + q(v.first);
        first = false;
        k.addVertex(v.first, v.second->getInfo());
    }
    std::cout << "\"order\":" << order << "],\n";
    std::string orderK = "[";
    first = true;
    for (auto v : k.getVertexSet()) {
        orderK += (first ? "" : ",") + q(v.first);
        first = false;
    }
    std::cout << "\"orderUndirected\":" << orderK << "],\n";

    std::cout << "\"airports\":" << m.numberOfAirports() << ",\"flights\":" << m.numberOfFlights() << ",\n";

    std::cout << "\"perAirport\":{";
    first = true;
    for (std::string c : {"OPO", "LIS", "JFK", "CDG", "ATL", "SYD", "GKA", "FNC", "PDL"}) {
        auto v = V(c);
        auto p = m.nFlightAirlineInAirport(v);
        std::cout << (first ? "" : ",") << "\n " << q(c) << ":{\"departures\":" << p.first
                  << ",\"airlines\":" << p.second
                  << ",\"countries\":" << keys(m.airportToCountries(v))
                  << ",\"destAirports\":" << m.nDestinationsAirports(v).size()
                  << ",\"destCities\":" << levels(m.nDestinationsCities(v))
                  << ",\"destCountries\":" << levels(m.nDestinationsCountries(v));
        for (int s = 1; s <= 4; s++) {
            std::cout << ",\"reach" << s << "\":[" << m.nReachableDestinationsAirports(v, s).size() << ","
                      << m.nReachableDestinationsCities(v, s).size() << ","
                      << m.nReachableDestinationsCountries(v, s).size() << "]";
        }
        std::cout << "}";
        first = false;
    }
    std::cout << "},\n";

    std::cout << "\"cityCountries\":{\"Porto\":" << keys(m.cityToCountries("Porto"))
              << ",\"London\":" << m.cityToCountries("London").size() << "},\n";
    std::cout << "\"flightsPerCity\":{\"London\":" << m.nFlightPerCityOne("London")
              << ",\"Paris\":" << m.nFlightPerCityOne("Paris") << "},\n";
    std::cout << "\"flightsPerAirline\":{\"TAP\":" << m.nFlightPerAirlineOne("TAP")
              << ",\"RYR\":" << m.nFlightPerAirlineOne("RYR") << "},\n";

    auto mt = m.maxTrip();
    std::cout << "\"maxTrip\":{\"stops\":" << mt.second << ",\"pairs\":[";
    for (size_t i = 0; i < mt.first.size(); i++)
        std::cout << (i ? "," : "") << "[" << q(mt.first[i].first) << "," << q(mt.first[i].second) << "]";
    std::cout << "]},\n";

    std::cout << "\"topTraffic\":[";
    auto top = m.nGreatestAirTrafficCapacity(20);
    for (size_t i = 0; i < top.size(); i++)
        std::cout << (i ? "," : "") << "[" << q(top[i].first.getCode()) << "," << top[i].second << "]";
    std::cout << "],\n";

    std::cout << "\"essential\":" << keys(m.essentialAirports()) << ",\n";

    vector<std::string> none;
    std::cout << "\"routes\":{\n";
    std::cout << " \"OPO>SYD\":" << paths(m.AirportToAirport(V("OPO"), V("SYD"))) << ",\n";
    std::cout << " \"OPO>GKA\":" << paths(m.AirportToAirport(V("OPO"), V("GKA"))) << ",\n";
    std::cout << " \"FNC>HNL\":" << paths(m.AirportToAirport(V("FNC"), V("HNL"))) << ",\n";
    std::cout << " \"OPO>SYD only TAP,UAL,Qantas\":"
              << paths(m.AirportToAirportWF(V("OPO"), V("SYD"), {"TAP", "UAL", "Qantas"})) << ",\n";
    std::cout << " \"OPO>city London\":" << paths(m.AirportToCity(V("OPO"), "London", none)) << ",\n";
    std::cout << " \"city Porto>city Sydney\":" << paths(m.CityToCity("Porto", "Sydney", none)) << ",\n";
    std::cout << " \"city Lisbon>city Tokyo\":" << paths(m.CityToCity("Lisbon", "Tokyo", none)) << ",\n";
    std::cout << " \"city Paris>JFK only AFR,DAL\":"
              << paths(m.CityToAirport("Paris", V("JFK"), {"AFR", "DAL"})) << ",\n";
    std::cout << " \"geo 41.15,-8.61>geo -33.87,151.21\":"
              << paths(m.GeoCordinatesToGeoCordinates(41.15, -33.87, -8.61, 151.21, none)) << ",\n";
    std::cout << " \"geo 64.13,-21.9>city Cape Town\":"
              << paths(m.GeoCordinatesToCity(64.13, -21.9, "Cape Town", none)) << ",\n";
    std::cout << " \"OPO>geo 35.68,139.69\":"
              << paths(m.AirportToGeoCordinates(V("OPO"), 35.68, 139.69, none)) << ",\n";
    auto mini = m.AirportToAirport(V("OPO"), V("SYD"));
    m.minimizeAirlines(mini);
    std::cout << " \"OPO>SYD minimized\":" << paths(mini) << ",\n";
    auto mini2 = m.CityToCity("Lisbon", "Tokyo", none);
    m.minimizeAirlines(mini2);
    std::cout << " \"city Lisbon>city Tokyo minimized\":" << paths(mini2) << "\n";
    std::cout << "}\n}\n";
    return 0;
}
