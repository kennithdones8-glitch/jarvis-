"use strict";
// Kerbside Grand Prix — Grand Prix Series data: the rival teams, the drivers, the formula car, development, sponsors,
// points and money. Everything here is fictional and original: no real series, team, driver, sponsor or place.
// Plain data plus two small pure helpers (carSpec, idealSetup); racer-formula-career.js runs the season with it.
(function (root) {
  // ---------------------------------------------------------------- The formula car
  // One spec for every car in the series; each team's four performance areas (0–100, 80 is a good midfield car) move
  // it a little. Tuned with real AI laps against the quickest S-class road cars with every upgrade (nitro off):
  // Harbour 10.08 s vs the Phantom LMP1's 10.73 s, Kerbside 13.83 s vs 14.87 s (6–7% a lap quicker), and a top
  // speed of 640 / 0.62 ≈ 1,032 units/s ≈ 372 km/h. The best team (92/92/90) and the worst (64/62/64) are 2.0–2.3%
  // apart over a lap on Harbour, Kerbside and the Ridge.
  const BASE_SPEC = { acc: 640, drag: 0.62, grip: 11, brake: 1350, steer: 3.3, mass: 0.75, turbo: 0, aero: 1, slide: 0, offroad: 0,
    drive: "R", band: 0.3, tyre: { dry: 1, wet: 1 }, nitro: { push: 300, burn: 0.4, fill: 0.05, cap: 1.2 } };
  // How much a full step of each area (20 points either side of 80) changes the spec.
  const PERF_EFFECT = { engine: { acc: 0.02 }, aero: { grip: 0.018, drag: 0.004 }, chassis: { grip: 0.008, brake: 0.03, steer: 0.018 } };
  const AREAS = ["aero", "engine", "chassis", "reliability"];
  const AREA_INFO = {
    aero: { name: "Aerodynamics", blurb: "Downforce: more grip through every corner, a touch more drag." },
    engine: { name: "Power unit", blurb: "Acceleration and top speed." },
    chassis: { name: "Chassis", blurb: "Braking, turn-in and mechanical grip." },
    reliability: { name: "Reliability", blurb: "Fewer failures: a car that sees the flag scores." },
  };
  function carSpec(perf) {
    const p = perf || {}, n = (k) => ((typeof p[k] === "number" ? p[k] : 80) - 80) / 20, e = n("engine"), a = n("aero"), c = n("chassis"), F = PERF_EFFECT;
    return { ...BASE_SPEC, tyre: { ...BASE_SPEC.tyre }, nitro: { ...BASE_SPEC.nitro },
      acc: +(BASE_SPEC.acc * (1 + F.engine.acc * e)).toFixed(2),
      grip: +(BASE_SPEC.grip * (1 + F.aero.grip * a + F.chassis.grip * c)).toFixed(4),
      drag: +(BASE_SPEC.drag * (1 + F.aero.drag * a)).toFixed(4),
      brake: +(BASE_SPEC.brake * (1 + F.chassis.brake * c)).toFixed(1),
      steer: +(BASE_SPEC.steer * (1 + F.chassis.steer * c)).toFixed(4) };
  }
  // Reliability 0–100 → the chance (0–1) the car runs trouble-free (passed to the race rules as `reliability`).
  const reliabilityOf = (r) => Math.max(0.85, Math.min(0.995, 0.85 + 0.145 * ((typeof r === "number" ? r : 80) / 100)));

  // ---------------------------------------------------------------- Car setup
  // Four knobs, −2…+2 each. Every circuit character has an ideal; practice tells you which way to go.
  const SETUP_KEYS = ["wing", "gear", "brake", "ride"];
  const SETUP_INFO = {
    wing: { name: "Wing", lo: "Low drag", hi: "High downforce" },
    gear: { name: "Gearing", lo: "Short (acceleration)", hi: "Long (top speed)" },
    brake: { name: "Brake balance", lo: "Rearward", hi: "Forward" },
    ride: { name: "Ride height", lo: "Low and stiff", hi: "High and soft" },
  };
  // The engineer's baseline for each circuit character (the same table the race rules and the screens use).
  const IDEAL = { fast: { wing: -1, gear: 1, brake: 0, ride: 0 }, technical: { wing: 1, gear: -1, brake: 0, ride: -1 },
    street: { wing: 2, gear: -1, brake: 1, ride: 1 }, mixed: { wing: 0, gear: 0, brake: 0, ride: 0 } };
  // trackKey is accepted for a per-circuit answer later; today the character decides.
  function idealSetup(trackKey, character) { return { ...(IDEAL[character] || IDEAL.mixed) }; }

  // ---------------------------------------------------------------- Rival teams
  // perf: aero, engine, chassis, reliability (0–100). budget: ₭ a season for development (richer teams develop
  // faster). Two colours each; a base town and country (fictional).
  const TEAMS = {
    valcrest: { pattern: "sweep", name: "Valcrest Works", short: "Valcrest", color: "#b3122e", color2: "#d9dde3", base: "Arlen, Norvania", decal: "stripe",
      character: "The works team of a grand old carmaker: the deepest pockets in the paddock and the weight of expectation.",
      perf: { aero: 90, engine: 91, chassis: 88, reliability: 86 }, budget: 420000 },
    halden: { pattern: "arrow", name: "Halden Aero Racing", short: "Halden", color: "#13a3a0", color2: "#f4f4f2", base: "Wexmoor, Lindmark", decal: "sash",
      character: "Wind-tunnel obsessives with an aircraft maker's money. Untouchable in fast corners, fragile everywhere else.",
      perf: { aero: 93, engine: 84, chassis: 85, reliability: 76 }, budget: 360000 },
    kestrel: { pattern: "split", name: "Kestrel Power Racing", short: "Kestrel", color: "#ef6a1a", color2: "#16181c", base: "Tarrow, Ostmark", decal: "bolt",
      character: "The engine supplier's own team: the strongest power unit on the grid in a car still finding its corners.",
      perf: { aero: 80, engine: 93, chassis: 79, reliability: 88 }, budget: 320000 },
    brightwater: { pattern: "stripes", name: "Brightwater GP", short: "Brightwater", color: "#2a62d4", color2: "#f2c230", base: "Port Liss, Belvaro", decal: "hoops",
      character: "A slick midfield outfit run like a marketing agency. Every sticker on the car is sold twice.",
      perf: { aero: 81, engine: 80, chassis: 82, reliability: 84 }, budget: 260000 },
    ostara: { pattern: "sweep", name: "Ostara Racing", short: "Ostara", color: "#7b3fc4", color2: "#d8b04a", base: "Cassel, Sorrenza", decal: "checker",
      character: "A newcomer backed by an impatient billionaire. Spends big, hires and fires fast.",
      perf: { aero: 77, engine: 79, chassis: 76, reliability: 72 }, budget: 300000 },
    pellan: { pattern: "stripes", name: "Pellan & Rourke", short: "Pellan", color: "#1f7a46", color2: "#efe6cf", base: "Hollin Vale, Aldwyn", decal: "stripe",
      character: "A family team older than most of its rivals: clever, careful, forever a few pounds short.",
      perf: { aero: 74, engine: 75, chassis: 80, reliability: 85 }, budget: 190000 },
    tinplate: { pattern: "split", name: "Tinplate Racing", short: "Tinplate", color: "#8b9198", color2: "#ff4f8b", base: "Grisford, Varenne", decal: "flame",
      character: "Scrappy privateers in a converted bus depot. Second-hand parts, first-hand nerve.",
      perf: { aero: 64, engine: 66, chassis: 66, reliability: 70 }, budget: 140000 },
  };
  const TEAM_IDS = Object.keys(TEAMS);
  // Your new team starts in the lower midfield with a customer power unit.
  const PLAYER_PERF = { aero: 72, engine: 76, chassis: 72, reliability: 78 };

  // ---------------------------------------------------------------- Drivers
  // Ratings 0–100: pace (one-lap and race speed), racecraft (wheel-to-wheel), tyre (making them last), wet. style is
  // how the AI drives them (a racer.js personality). salary: ₭ a season (paid an eighth each round). until: the season their contract ends.
  const D = (code, name, num, nation, age, pace, racecraft, tyre, wet, style, salary, team, until, bio) =>
    ({ code, name, num, nation, age, pace, racecraft, tyre, wet, style, salary, team, until, bio, ratings: { pace, racecraft, tyre, wet } });
  const DRIVERS = {
    varrin: D("VRN", "Teo Varrin", 1, "Norvania", 29, 95, 90, 86, 88, "technical", 128000, "valcrest", 2, "Reigning champion. Never raises his voice and never wastes a lap."),
    marrow: D("MRW", "Ilse Marrow", 14, "Lindmark", 26, 90, 86, 88, 84, "balanced", 88000, "valcrest", 1, "Quick, patient, tired of being called the number two."),
    okonjo: D("OKO", "Casimir Okonjo", 8, "Belvaro", 27, 92, 84, 80, 90, "aggressive", 104000, "halden", 2, "Brakes later than anyone and apologises afterwards. Sometimes."),
    tamsin: D("TAM", "Rhea Tamsin", 21, "Aldwyn", 24, 88, 83, 85, 86, "technical", 72000, "halden", 1, "An engineer's daughter who reads tyre data for fun."),
    achterberg: D("ACH", "Juno Achterberg", 5, "Ostmark", 31, 89, 91, 84, 79, "defensive", 84000, "kestrel", 1, "The hardest driver on the grid to pass. Ask anyone who has tried."),
    strand: D("STR", "Lev Strand", 30, "Kestland", 22, 86, 78, 76, 82, "aggressive", 48000, "kestrel", 2, "Kestrel's academy graduate: raw speed, a temper to match."),
    halabi: D("HAL", "Noor Halabi", 11, "Tamaris", 28, 87, 85, 89, 83, "balanced", 68000, "brightwater", 2, "Makes a set of mediums last longer than physics allows."),
    quill: D("QUI", "Benedikt Quill", 3, "Varenne", 34, 84, 88, 87, 85, "opportunistic", 60000, "brightwater", 1, "Fourteen seasons in, still finds a gap nobody else saw."),
    brenn: D("BRN", "Saskia Brenn", 17, "Sorrenza", 25, 86, 80, 81, 88, "aggressive", 64000, "ostara", 1, "Signed for a fortune, expected to win by Tuesday."),
    adeyemi: D("ADE", "Owen Adeyemi", 9, "Castellan", 30, 83, 84, 82, 80, "balanced", 52000, "ostara", 2, "Steady points, steady smile, steady pay rises."),
    wren: D("WRE", "Tomasz Wren", 27, "Aldwyn", 32, 82, 86, 88, 87, "technical", 44000, "pellan", 2, "Pellan & Rourke's rock. Brilliant when it rains."),
    harrow: D("HRW", "Yuki Harrow", 44, "Lindmark", 23, 84, 79, 80, 81, "opportunistic", 40000, "pellan", 1, "Grew up sweeping the Pellan garage floor. Now drives for them."),
    delange: D("DLA", "Pim de Lange", 19, "Varenne", 26, 80, 81, 78, 84, "defensive", 28000, "tinplate", 1, "Paid his own way here and drives like it's all on the line. It is."),
    vasco: D("VAS", "Iria Vasco", 6, "Castellan", 21, 81, 74, 76, 79, "aggressive", 24000, "tinplate", 2, "Nineteen-race rookie record: four crashes, two miracles."),
    // free agents and juniors: the market at the start
    calloway: D("CAL", "Esme Calloway", 33, "Belvaro", 20, 83, 75, 79, 80, "opportunistic", 25600, null, 0, "Junior champion last year. Waiting by the phone."),
    ostrov: D("OST", "Rafael Ostrov", 12, "Ostmark", 35, 82, 87, 86, 83, "defensive", 38400, null, 0, "Released by a works team, still has a podium or two in him."),
    navarre: D("NAV", "Kit Navarre", 71, "Tamaris", 19, 79, 70, 74, 77, "aggressive", 14400, null, 0, "Teenage karting legend with a lot to learn and no fear at all."),
    cruzlind: D("CRZ", "Mateo Cruz-Lind", 23, "Sorrenza", 27, 81, 80, 82, 78, "balanced", 30400, null, 0, "Solid, sensible, criminally underrated."),
    fenwick: D("FEN", "Amara Fenwick", 52, "Kestland", 22, 82, 77, 80, 86, "technical", 24000, null, 0, "Test driver for two teams, race driver for none. Yet."),
    bramwell: D("BRA", "Hugo Bramwell", 2, "Norvania", 37, 78, 85, 84, 82, "defensive", 20800, null, 0, "Former title contender on a farewell tour, if anyone will have him."),
  };
  // Each driver's own helmet colour (teammates in one livery are told apart by it), passed to the car art as look.helmet.
  const HELMETS = {"varrin": "#f2d024", "marrow": "#3fa7f5", "okonjo": "#ff7a1a", "tamsin": "#9b5cf0", "achterberg": "#e8e8e8", "strand": "#33d17a", "halabi": "#ff5a8a", "quill": "#1fbfb8", "brenn": "#f04a3a", "adeyemi": "#7fd0ff", "wren": "#d9b45f", "harrow": "#ff9ec4", "delange": "#ffb000", "vasco": "#5ad1ff", "calloway": "#c7f04a", "ostrov": "#b0b4bb", "navarre": "#ff3fb4", "cruzlind": "#4a7bff", "fenwick": "#ffe066", "bramwell": "#a0522d"};
  for (const [id, c] of Object.entries(HELMETS)) if (DRIVERS[id]) DRIVERS[id].helmet = c;
  const HELMET_COLOURS = Object.values(HELMETS);
  // Fictional name parts for juniors who come into the series when veterans retire.
  const JUNIOR_NAMES = { first: ["Ari", "Bex", "Cal", "Dov", "Edda", "Fen", "Gil", "Hana", "Ivo", "Jory", "Kaia", "Lio", "Mira", "Nils", "Oda", "Pax", "Quin", "Rosa", "Sven", "Tali", "Ude", "Vida", "Wim", "Xan", "Yara", "Zev"],
    last: ["Ambry", "Bellweather", "Corran", "Dunmore", "Eskel", "Farrow", "Galt", "Hesketh", "Ingle", "Jarrow", "Kell", "Lusk", "Marlo", "Nettle", "Orrin", "Pask", "Quarry", "Rook", "Selby", "Thorne", "Umber", "Vance", "Wilder", "Yeld"] };
  const NATIONS = ["Norvania", "Lindmark", "Belvaro", "Aldwyn", "Ostmark", "Kestland", "Tamaris", "Varenne", "Sorrenza", "Castellan"];

  // ---------------------------------------------------------------- Development (R&D)
  // Five project levels per area each season (the rules reset the ladder every winter). Each level costs more and
  // takes longer to build than the one before; the parts arrive `rounds` races after you order them and add `gain`
  // to that area (gains shrink as an area nears 100).
  const RD_LEVELS = [
    { cost: 30000, rounds: 1, gain: 3 },
    { cost: 45000, rounds: 1, gain: 3 },
    { cost: 65000, rounds: 2, gain: 3 },
    { cost: 90000, rounds: 2, gain: 3 },
    { cost: 120000, rounds: 3, gain: 3 },
  ];
  const RD = Object.fromEntries(AREAS.map((k) => [k, { ...AREA_INFO[k], max: RD_LEVELS.length }]));
  const BUDGET_CAP = 360000;            // the most a team may spend on development in a season
  const START_BUDGET = 320000;          // your team's bank on day one
  const OPS_COST = 12000;               // freight, crew and parts every round
  const POINT_MONEY = 900;              // prize money per championship point scored, paid after each race or sprint
  const SEASON_PRIZE = [220000, 180000, 150000, 125000, 105000, 90000, 75000, 60000];   // by teams' championship place
  const RELEASE_SHARE = 0.5;            // releasing a driver pays half of their remaining salary
  const BUYOUT_ROUNDS = 6;              // prising a driver from a rival: six rounds of salary per contract season left
  const MAX_SPONSORS = 2;

  // ---------------------------------------------------------------- Sponsors (fictional brands)
  // pay: ₭ a round; goal checked after every race: bonus if met, penalty (taken from the pay) if missed. minPlace:
  // the worst teams' championship place they'll sign with (8 = anyone).
  //   goal types: points {n} (team scores ≥ n this round), finish (both cars see the flag), top {n} (a car in the top
  //   n), podium, win, beat (your best car ahead of the target team's best: the team just ahead of you when signed)
  const SPONSORS = {
    driftwood: { name: "Driftwood Coffee", pay: 9000, minPlace: 8, goal: { type: "finish" }, bonus: 3000, penalty: 2000, blurb: "Both cars to the flag, every time." },
    larkspur: { name: "Larkspur Telecom", pay: 12000, minPlace: 8, goal: { type: "points", n: 1 }, bonus: 4000, penalty: 3000, blurb: "Score every weekend." },
    quayside: { name: "Quayside Freight", pay: 14000, minPlace: 7, goal: { type: "beat" }, bonus: 6000, penalty: 4000, blurb: "Beat the team just ahead of you." },
    emberline: { name: "Emberline Batteries", pay: 15000, minPlace: 6, goal: { type: "top", n: 6 }, bonus: 5000, penalty: 4000, blurb: "A car in the top six." },
    northgale: { name: "Northgale Outdoor", pay: 13000, minPlace: 8, goal: { type: "top", n: 10 }, bonus: 3000, penalty: 3000, blurb: "A car in the points." },
    silverfin: { name: "Silverfin Bank", pay: 20000, minPlace: 4, goal: { type: "podium" }, bonus: 9000, penalty: 7000, blurb: "Podiums, please." },
    marigold: { name: "Marigold Fizz", pay: 11000, minPlace: 8, goal: { type: "points", n: 4 }, bonus: 4000, penalty: 2500, blurb: "Four points a weekend keeps the fizz flowing." },
    halcyonair: { name: "Kitewing Air", pay: 17000, minPlace: 5, goal: { type: "points", n: 10 }, bonus: 7000, penalty: 5000, blurb: "Ten points a round." },
    obsidian: { name: "Obsidian Watches", pay: 26000, minPlace: 2, goal: { type: "win" }, bonus: 12000, penalty: 9000, blurb: "Only winners wear Obsidian." },
    tallow: { name: "Tallow & Finch Tools", pay: 10000, minPlace: 8, goal: { type: "beat" }, bonus: 4000, penalty: 2000, blurb: "Show up the team above you." },
  };

  // ---------------------------------------------------------------- Points, tyres, lengths
  const POINTS = { race: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], sprint: [8, 7, 6, 5, 4, 3, 2, 1], fastestLap: 1, fastestTop: 10 };
  const LENGTHS = { short: 5, medium: 10, long: 20 };
  const DRY_TYRES = ["soft", "medium", "hard"], TYRES = ["soft", "medium", "hard", "inter", "wet"];
  const SPRINT_ROUNDS = [3, 6], ROUNDS = 8;
  // Fallback circuits for when the series circuits aren't loaded (tests, an older page): the four Kerbside tracks.
  const FALLBACK_TRACKS = ["kerbside", "harbour", "ridge", "oldtown", "kerbside", "harbour", "ridge", "oldtown"];
  // Team orders for your teammate. `rules` is what the race rules (racer-formula.js) are passed as formula.orders.
  const ORDERS = { free: "Race freely", hold: "Hold positions", support: "Teammate supports you", push: "Push: faster, more tyre wear", save: "Save the tyres" };
  const ORDER_RULES = { free: "free", hold: "hold", support: "letby", push: "push", save: "save" };
  const ORDER_ALIASES = { race: "free", letby: "support", let: "support" };

  const api = { BASE_SPEC, PERF_EFFECT, AREAS, AREA_INFO, carSpec, reliabilityOf, SETUP_KEYS, SETUP_INFO, IDEAL, idealSetup,
    TEAMS, TEAM_IDS, PLAYER_PERF, DRIVERS, HELMET_COLOURS, JUNIOR_NAMES, NATIONS, RD_LEVELS, RD, BUDGET_CAP, START_BUDGET, OPS_COST, POINT_MONEY,
    SEASON_PRIZE, RELEASE_SHARE, BUYOUT_ROUNDS, MAX_SPONSORS, SPONSORS, POINTS, LENGTHS, DRY_TYRES, TYRES, SPRINT_ROUNDS, ROUNDS,
    FALLBACK_TRACKS, ORDERS, ORDER_RULES, ORDER_ALIASES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KerbsideFormulaData = api;
})(typeof window !== "undefined" ? window : globalThis);
