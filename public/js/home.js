"use strict";

// The log out button is only there when someone is logged in
$("guest").hidden = Boolean($("logout"));
$("guest").addEventListener("click", playAsGuest);

async function loadLeaderboard() {
  const body = $("leaderboard");
  const message = (text) => body.replaceChildren(el("tr", {}, el("td", { colSpan: 4, className: "muted" }, text)));
  try {
    const { players, itemCount } = await api("GET", "/api/leaderboard");
    if (!players.length) return message("No catches yet. The first place is free.");
    body.replaceChildren(
      ...players.map((player, index) =>
        el(
          "tr",
          {},
          el("td", {}, String(index + 1)),
          el("td", {}, player.username),
          el("td", { className: "number" }, player.caught.toLocaleString("en")),
          el("td", { className: "number" }, `${player.found} of ${itemCount}`)
        )
      )
    );
  } catch (error) {
    message(error.message);
  }
}

loadLeaderboard();
