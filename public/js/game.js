"use strict";

let player = null;
let phase = "idle"; // idle, waiting, bite or busy
let timer = null;

function setPhase(next, message) {
  phase = next;
  $("scene").dataset.state = next;
  // The button stays enabled while busy so it keeps keyboard focus
  $("rod").disabled = !player;
  $("rod").textContent = next === "waiting" || next === "bite" ? "Reel in" : "Cast line";
  if (message !== undefined) $("status").textContent = message;
}

function fail(error) {
  if (error.status === 401) location.href = "/login";
  $("error").textContent = error.message;
}

// Fishing

function waitForBite(waitMs) {
  setPhase("waiting", "Waiting for a bite");
  timer = setTimeout(() => {
    setPhase("bite", "Something's on the hook, reel it in!");
    timer = setTimeout(() => setPhase("idle", "It got away."), player.biteWindowMs);
  }, waitMs);
}

async function cast() {
  $("catch").hidden = true;
  setPhase("busy", "Casting");
  try {
    const { waitMs } = await api("POST", "/api/cast");
    waitForBite(waitMs);
  } catch (error) {
    setPhase("idle", "");
    fail(error);
  }
}

async function reel() {
  clearTimeout(timer);
  setPhase("busy", "Reeling in");
  try {
    const { result, itemId, state } = await api("POST", "/api/reel");
    if (result === "caught") {
      const isNew = !player.items.find((item) => item.id === itemId).caught;
      const item = state.items.find((entry) => entry.id === itemId);
      showCatch(item, isNew);
    }
    render(state);
    setPhase("idle", {
      caught: "Nice catch!",
      early: "Too early, there was nothing on the hook yet.",
      late: "It got away.",
    }[result]);
  } catch (error) {
    setPhase("idle", "");
    fail(error);
  }
}

function useRod() {
  if (!player || phase === "busy") return;
  $("error").textContent = "";
  if (phase === "idle") cast();
  else reel();
}

function showCatch(item, isNew) {
  $("catch-image").src = itemImage(item.name);
  $("catch-name").textContent = item.name;
  $("catch-detail").textContent = `${isNew ? "New in your collection. " : ""}Worth ${plural(item.price, "coin")}.`;
  $("catch").hidden = false;
}

// Inventory and enchantments

async function trade(url, body) {
  $("error").textContent = "";
  try {
    render((await api("POST", url, body)).state);
  } catch (error) {
    fail(error);
  }
}

// Lists are rebuilt after each change, so put focus back on the same button
function replaceRows(list, rows) {
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  list.replaceChildren(...rows);
  if (focused) list.querySelector(`[data-key="${focused}"]`)?.focus();
}

function actionButton(text, key, label, onclick, disabled = false) {
  const button = el("button", { type: "button", className: "button secondary", onclick, disabled }, text);
  button.dataset.key = key;
  button.setAttribute("aria-label", label);
  return button;
}

function inventoryRow(item) {
  const sell = (quantity) => () => trade("/api/sell", { itemId: item.id, quantity });
  const buttons = el(
    "div",
    { className: "actions" },
    actionButton("Sell 1", `one-${item.id}`, `Sell one ${item.name}`, sell(1))
  );
  if (item.quantity > 1) {
    buttons.append(actionButton("Sell all", `all-${item.id}`, `Sell all ${item.name}`, sell(item.quantity)));
  }
  return el(
    "li",
    {},
    itemIcon(item.name),
    el(
      "div",
      { className: "grow" },
      `${item.quantity} x ${item.name}`,
      el("span", { className: "muted" }, `${plural(item.price, "coin")} each`)
    ),
    buttons
  );
}

function enchantmentRow({ key, name, effect, level, maxLevel, cost }) {
  const action = cost
    ? actionButton(plural(cost, "coin"), key, `Buy ${name} level ${level + 1} for ${plural(cost, "coin")}`,
        () => trade("/api/enchant", { key }), player.coins < cost)
    : el("span", { className: "muted" }, "Max level");
  return el(
    "li",
    {},
    el("div", { className: "grow" }, `${name} ${level}/${maxLevel}`, el("span", { className: "muted" }, effect)),
    action
  );
}

function collectionCell(item) {
  const cell = el("li", { className: item.caught ? "" : "missing" }, itemIcon(item.name), item.name);
  cell.append(el("span", { className: item.caught ? "muted" : "visually-hidden" }, item.caught ? ` ${item.caught}` : " not found yet"));
  return cell;
}

function render(state) {
  player = state;
  const owned = state.items.filter((item) => item.quantity > 0);
  const worth = owned.reduce((sum, item) => sum + item.quantity * item.price, 0);

  $("coins").textContent = state.coins.toLocaleString("en");
  $("caught").textContent = state.totalCaught.toLocaleString("en");
  $("rank").textContent = state.rank ? `#${state.rank}` : "-";
  $("guest-notice").hidden = !state.isGuest;
  $("account-name").textContent = state.isGuest ? `Guest (${state.username})` : `${state.username}, ${state.email}`;
  $("delete-password-label").hidden = state.isGuest;
  $("delete-password").required = !state.isGuest;

  replaceRows($("enchantments"), state.enchantments.map(enchantmentRow));
  replaceRows($("inventory"), owned.map(inventoryRow));
  $("inventory").hidden = $("sell-all").hidden = !owned.length;
  $("empty").hidden = owned.length > 0;
  $("sell-all").textContent = `Sell everything for ${plural(worth, "coin")}`;

  $("found").textContent = `${state.items.filter((item) => item.caught).length} of ${state.items.length}`;
  $("collection").replaceChildren(...state.items.map(collectionCell));
}

// Dialogs

const deleteDialog = $("delete-dialog");
$("delete-open").addEventListener("click", () => {
  $("delete-error").textContent = "";
  $("delete-password").value = "";
  deleteDialog.showModal();
});
$("delete-cancel").addEventListener("click", () => deleteDialog.close());
$("delete-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await api("DELETE", "/api/account", { password: $("delete-password").value });
    location.href = "/home";
  } catch (error) {
    $("delete-error").textContent = error.message;
  }
});

if (new URLSearchParams(location.search).has("welcome")) {
  history.replaceState(null, "", location.pathname);
  const music = new Audio("/public/sounds/starman_meme.mp3");
  music.preload = "none";
  $("welcome-music").addEventListener("click", () => music.play());
  $("welcome-close").addEventListener("click", () => $("welcome").close());
  $("welcome").addEventListener("close", () => music.pause());
  $("welcome").showModal();
}

// Start

const hour = new Date().getHours();
$("scene").dataset.time = hour >= 21 || hour < 6 ? "night" : hour >= 17 ? "evening" : "day";

$("rod").addEventListener("click", useRod);
$("sell-all").addEventListener("click", () => trade("/api/sell", {}));
document.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.repeat) return;
  // Leave Space alone where it already does something
  if (event.target.closest("button, a, input, dialog") || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  useRod();
});

api("GET", "/api/me")
  .then((state) => {
    render(state);
    // Pick up a cast that was still running before a reload
    if (state.cast) waitForBite(state.cast.waitMs);
    else setPhase("idle", "Cast your line to start.");
  })
  .catch((error) => {
    $("status").textContent = "";
    fail(error);
  });
