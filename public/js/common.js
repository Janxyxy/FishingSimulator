"use strict";

const $ = (id) => document.getElementById(id);

async function api(method, url, body) {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Something went wrong, try again");
    error.status = response.status;
    throw error;
  }
  return data;
}

// Builds an element. Strings always become text, never HTML.
function el(tag, props = {}, ...children) {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

const itemImage = (name) => `/public/images/Loot/${encodeURIComponent(name.replaceAll(" ", "_"))}.png`;
const itemIcon = (name) => el("img", { className: "icon", src: itemImage(name), alt: "", width: 36, height: 36 });
const plural = (count, word) => `${count.toLocaleString("en")} ${word}${count === 1 ? "" : "s"}`;

async function playAsGuest() {
  $("error").textContent = "";
  try {
    await api("POST", "/api/guest");
    location.href = "/mainpage";
  } catch (error) {
    $("error").textContent = error.message;
  }
}

$("logout")?.addEventListener("click", async () => {
  try {
    await api("POST", "/api/logout");
    location.href = "/home";
  } catch (error) {
    alert(error.message);
  }
});
