// Game rules. Everything here is pure, so it can be tested without a database.

const ITEMS = [
  // name, category, base chance, sell price
  ["Raw Cod", "Fish", 51.0, 2],
  ["Raw Salmon", "Fish", 21.3, 4],
  ["Pufferfish", "Fish", 11.1, 6],
  ["Tropical Fish", "Fish", 1.7, 25],
  ["Lily Pad", "Junk", 1.7, 1],
  ["Bone", "Junk", 1.0, 1],
  ["Bowl", "Junk", 1.0, 1],
  ["Leather", "Junk", 1.0, 2],
  ["Leather Boots", "Junk", 1.0, 2],
  ["Rotten Flesh", "Junk", 1.0, 1],
  ["Tripwire Hook", "Junk", 1.0, 2],
  ["Water Bottle", "Junk", 1.0, 1],
  ["Stick", "Junk", 0.5, 1],
  ["String", "Junk", 0.5, 1],
  ["Fishing Rod", "Junk", 0.2, 5],
  ["10x Ink Sac", "Junk", 0.1, 15],
  ["Enchanted Bow", "Treasure", 0.8, 50],
  ["Enchanted Book", "Treasure", 0.8, 60],
  ["Enchanted Fishing Rod", "Treasure", 0.8, 45],
  ["Name Tag", "Treasure", 0.8, 30],
  ["Nautilus Shell", "Treasure", 0.8, 40],
  ["Saddle", "Treasure", 0.8, 35],
  ["Axolotl", "Fish", 0.05, 500],
].map(([name, category, chance, price]) => ({ name, category, chance, price }));

const DEFAULT_TIMES = { min: 3, max: 5 };

// How long a fish stays on the hook. The server allows a little more than the
// browser shows, so a slow connection does not cost anyone a catch.
const BITE_WINDOW_MS = 3000;
const BITE_GRACE_MS = 2000;

const ENCHANTMENTS = {
  luck: {
    name: "Luck of the Sea",
    column: "luck_level",
    costs: [100, 400, 1200],
    effect: "More treasure, less junk",
  },
  lure: {
    name: "Lure",
    column: "lure_level",
    costs: [75, 300, 900],
    effect: "Each level cuts the wait by 15%",
  },
};

function itemWeight(item, luck) {
  const base = Number(item.unenchanted_chance) || 0;
  if (item.category === "Treasure") return base * (1 + 0.42 * luck);
  if (item.category === "Junk") return base * (1 - 0.2 * luck);
  return base;
}

// Adds the real chance in percent for the given Luck of the Sea level.
function withChances(items, luck) {
  const total = items.reduce((sum, item) => sum + itemWeight(item, luck), 0);
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    category: item.category,
    price: item.price,
    chance: total ? (itemWeight(item, luck) / total) * 100 : 0,
  }));
}

function pickItem(items, luck, random = Math.random()) {
  const candidates = items.filter((item) => itemWeight(item, luck) > 0);
  if (!candidates.length) return null;
  const total = candidates.reduce((sum, item) => sum + itemWeight(item, luck), 0);
  let roll = random * total;
  for (const item of candidates) {
    roll -= itemWeight(item, luck);
    if (roll < 0) return item;
  }
  return candidates[candidates.length - 1];
}

function waitTime({ min, max }, lure, random = Math.random()) {
  return Math.round((min + random * (max - min)) * 1000 * (1 - 0.15 * lure));
}

module.exports = {
  ITEMS,
  DEFAULT_TIMES,
  BITE_WINDOW_MS,
  BITE_GRACE_MS,
  ENCHANTMENTS,
  withChances,
  pickItem,
  waitTime,
};
