"use strict";

const percent = (chance) => `${chance.toFixed(chance < 1 ? 2 : 1)}%`;

async function loadLoot() {
  try {
    const { luck, items } = await api("GET", "/api/items");
    if (luck) $("luck").textContent = `Your catch chances with Luck of the Sea level ${luck}.`;
    for (const category of ["Fish", "Treasure", "Junk"]) {
      const inCategory = items.filter((item) => item.category === category);
      const total = inCategory.reduce((sum, item) => sum + item.chance, 0);
      const list = el("ul", { className: "rows" });
      list.append(
        ...inCategory.map((item) =>
          el(
            "li",
            {},
            itemIcon(item.name),
            el("div", { className: "grow" }, item.name, el("span", { className: "muted" }, `Sells for ${plural(item.price, "coin")}`)),
            el("span", { className: "number" }, percent(item.chance))
          )
        )
      );
      $("loot").append(
        el("section", {}, el("h2", {}, `${category} `, el("span", { className: "muted" }, percent(total))), list)
      );
    }
  } catch (error) {
    $("error").textContent = error.message;
  }
}

loadLoot();
