const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const game = require("../lib/game");

const items = game.ITEMS.map((item, index) => ({ ...item, id: index + 1, unenchanted_chance: item.chance }));

function share(luck, category) {
  return game
    .withChances(items, luck)
    .filter((item) => item.category === category)
    .reduce((sum, item) => sum + item.chance, 0);
}

test("chances add up to 100 percent at every luck level", () => {
  for (const luck of [0, 1, 2, 3]) {
    assert.ok(Math.abs(share(luck, "Fish") + share(luck, "Junk") + share(luck, "Treasure") - 100) < 1e-9);
  }
});

test("luck raises treasure and lowers junk", () => {
  for (const luck of [1, 2, 3]) {
    assert.ok(share(luck, "Treasure") > share(luck - 1, "Treasure"));
    assert.ok(share(luck, "Junk") < share(luck - 1, "Junk"));
  }
});

test("pickItem covers the whole range", () => {
  assert.equal(game.pickItem(items, 0, 0).name, "Raw Cod");
  assert.equal(game.pickItem(items, 0, 0.9999999).name, "Axolotl");
  assert.equal(game.pickItem([], 0), null);
});

test("lure shortens the wait", () => {
  assert.equal(game.waitTime({ min: 3, max: 5 }, 0, 0), 3000);
  assert.equal(game.waitTime({ min: 3, max: 5 }, 0, 1), 5000);
  assert.equal(game.waitTime({ min: 2, max: 2 }, 3, 0.5), 1100);
});

test("every item has a picture", () => {
  for (const { name } of game.ITEMS) {
    const file = path.join(__dirname, "../public/images/Loot", `${name.replaceAll(" ", "_")}.png`);
    assert.ok(fs.existsSync(file), file);
  }
});
