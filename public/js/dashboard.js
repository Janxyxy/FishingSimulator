"use strict";

const settings = $("settings");

function showSettings({ min, max }) {
  settings.elements.min.value = min;
  settings.elements.max.value = max;
}

settings.addEventListener("submit", async (event) => {
  event.preventDefault();
  $("error").textContent = $("saved").textContent = "";
  try {
    showSettings(
      await api("PUT", "/api/admin/settings", {
        min: settings.elements.min.valueAsNumber,
        max: settings.elements.max.valueAsNumber,
      })
    );
    $("saved").textContent = "Saved";
  } catch (error) {
    $("error").textContent = error.message;
  }
});

async function showInventory(user) {
  $("error").textContent = "";
  try {
    const items = await api("GET", `/api/admin/users/${user.id}/items`);
    $("vault-title").textContent = `Inventory of ${user.username}`;
    $("vault-items").replaceChildren(
      ...(items.length
        ? items.map((item) =>
            el(
              "li",
              {},
              itemIcon(item.name),
              el("span", { className: "grow" }, item.name),
              `${item.quantity} (${item.caught} caught)`
            )
          )
        : [el("li", {}, "Nothing caught yet")])
    );
    $("vault").showModal();
  } catch (error) {
    $("error").textContent = error.message;
  }
}
$("vault-close").addEventListener("click", () => $("vault").close());

function userRow(user) {
  const name = user.username + (user.admin ? " (admin)" : "");
  const open = el("button", { type: "button", className: "link", onclick: () => showInventory(user) }, "Show");
  open.setAttribute("aria-label", `Show inventory of ${user.username}`);
  return el(
    "tr",
    {},
    el("td", {}, name),
    el("td", {}, user.guest ? "Guest" : user.email),
    el("td", {}, new Date(user.created).toLocaleDateString()),
    el("td", { className: "number" }, String(user.caught)),
    el("td", { className: "number" }, String(user.coins)),
    el("td", {}, open)
  );
}

Promise.all([api("GET", "/api/admin/settings"), api("GET", "/api/admin/users")])
  .then(([times, users]) => {
    showSettings(times);
    $("count").textContent = users.length;
    $("users").replaceChildren(...users.map(userRow));
  })
  .catch((error) => ($("error").textContent = error.message));
