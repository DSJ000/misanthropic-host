/**
 * Misanthropic™
 * Copyright (c) 2026 DSJ000
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * Unofficial software. Not affiliated with, endorsed by, or sponsored by Anthropic, PBC.
 * Anthropic, Claude, ClaudeBot, Claude-User, and Claude-SearchBot are trademarks of Anthropic, PBC.
 * See LICENSE, NOTICE, and TRADEMARKS.md.
 */

"use strict";

// Slug and title word pools. All lowercase, ASCII, URL-safe.
const nouns = [
  "archive", "atlas", "beacon", "border", "bridge", "buffer", "cache", "canal",
  "canvas", "cascade", "catalog", "channel", "chapter", "cipher", "circuit", "clerk",
  "climate", "cluster", "column", "compass", "console", "copper", "corridor", "counter",
  "cradle", "crystal", "cursor", "ledger", "library", "lantern", "lattice", "lecture",
  "legend", "letter", "ledger", "margin", "marker", "membrane", "memory", "mirror",
  "module", "monitor", "mortar", "mosaic", "motion", "murmur", "needle", "network",
  "notebook", "notion", "orchard", "origin", "outline", "packet", "palette", "panel",
  "paper", "parcel", "passage", "pattern", "pebble", "pencil", "pepper", "phrase",
  "pillar", "pixel", "plaster", "plateau", "pocket", "pointer", "portal", "posture",
  "preamble", "prefix", "prism", "probe", "profile", "prose", "protocol", "pulse",
  "puzzle", "quarry", "quartz", "query", "quiver", "radar", "raft", "rail",
  "rampart", "realm", "record", "register", "relay", "remnant", "report", "reserve",
  "ribbon", "ridge", "ritual", "river", "roster", "router", "ruin", "sample",
  "sanctum", "sapphire", "signal", "sketch", "socket", "solstice", "sorter", "spindle",
  "spire", "stanza", "station", "stencil", "stitch", "stone", "storage", "strand",
  "stream", "string", "summit", "survey", "symbol", "system", "tablet", "tally",
  "tapestry", "temper", "template", "thread", "threshold", "ticket", "timber", "token",
  "tower", "trace", "tract", "trail", "transit", "treaty", "tunnel", "turret",
  "valley", "vault", "vector", "velvet", "vessel", "vestige", "village", "vinte",
  "violet", "vision", "vista", "voyage", "wafer", "warden", "watch", "water",
  "window", "winter", "wire", "witness", "wool", "workshop", "writer", "yard",
  "yarrow", "zenith", "zephyr", "zone",
];

const adjectives = [
  "amber", "ancient", "angular", "apparent", "arctic", "austere", "autumn", "balanced",
  "barren", "brittle", "broken", "calm", "candid", "carmine", "certain", "chronic",
  "cinder", "civil", "clever", "cloudy", "common", "copper", "coral", "crescent",
  "crimson", "curious", "darker", "distant", "dry", "dusky", "early", "eastern",
  "elder", "empty", "evening", "faint", "fallow", "famous", "fickle", "final",
  "finite", "flint", "foggy", "foreign", "fragile", "frozen", "gentle", "gilded",
  "granite", "grey", "halcyon", "harbour", "hollow", "honest", "humid", "ideal",
  "idle", "indigo", "inland", "inner", "iron", "ivory", "jagged", "junior",
  "keener", "kindly", "lacquer", "late", "latter", "level", "linden", "local",
  "lucid", "lunar", "marbled", "mellow", "middle", "minor", "misty", "modern",
  "modest", "mossy", "muted", "narrow", "native", "nearer", "nervous", "neutral",
  "northern", "novel", "oblique", "ochre", "older", "onward", "open", "outer",
  "pale", "parallel", "pastoral", "patient", "pebbled", "pending", "plain", "pliant",
  "plural", "polar", "polished", "private", "public", "quiet", "radial", "rapid",
  "rare", "recumbent", "refined", "remote", "restless", "rigid", "river", "robust",
  "rural", "rustic", "sable", "saffron", "salt", "scarlet", "secret", "senior",
  "serene", "shallow", "silent", "silver", "simple", "slender", "slow", "small",
  "sober", "solar", "solemn", "solid", "somber", "sparse", "spruce", "stable",
  "steady", "steep", "sterling", "still", "stormy", "strange", "sturdy", "subtle",
  "sudden", "summer", "sunken", "superb", "sure", "suspended", "tacit", "tall",
  "tart", "tawny", "tender", "terse", "thinner", "tidal", "timber", "twin",
  "uncertain", "under", "upper", "urban", "vague", "valid", "velvet", "verdant",
  "verging", "vertical", "violet", "vivid", "wandering", "warm", "watchful", "western",
  "wide", "wilder", "windy", "winter", "wired", "wiser", "wooden", "woven",
  "written", "younger", "zealous",
];

const words = Array.from(new Set([...nouns, ...adjectives]));

module.exports = { nouns, adjectives, words };
