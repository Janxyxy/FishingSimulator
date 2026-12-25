const fs = require("fs");
const path = require("path");

const VIEWS = path.join(__dirname, "..", "views");
const read = (name) => fs.readFileSync(path.join(VIEWS, `${name}.html`), "utf8");

const layout = read("layout");
const version = Date.now().toString(36); // new URL for css and js after each start

const PAGES = {
  home: { title: "Fishing Simulator", script: "home" },
  game: { title: "Game", script: "game" },
  loot: { title: "Loot table", script: "loot" },
  login: { title: "Log in", script: "auth" },
  register: { title: "Sign up", script: "auth" },
  dashboard: { title: "Admin", script: "dashboard" },
  denied: { title: "No access" },
  notfound: { title: "Page not found" },
};
for (const [name, page] of Object.entries(PAGES)) page.body = read(name);

function navigation(user, current) {
  const links = [["/mainpage", "Game", "game"], ["/docs", "Loot table", "loot"]];
  if (user && user.admin) links.push(["/dashboard", "Admin", "dashboard"]);
  if (!user) links.push(["/login", "Log in", "login"]);
  if (!user || user.is_guest) links.push(["/register", "Sign up", "register"]);
  const html = links.map(
    ([href, text, page]) => `<a href="${href}"${page === current ? ' aria-current="page"' : ""}>${text}</a>`
  );
  if (user) html.push('<button type="button" class="link" id="logout">Log out</button>');
  return html.join("\n        ");
}

function sendPage(req, res, name, status = 200) {
  const page = PAGES[name];
  const values = {
    title: name === "home" ? page.title : `${page.title} - Fishing Simulator`,
    nav: navigation(req.user, name),
    body: page.body,
    script: page.script ? `<script src="/public/js/${page.script}.js?v=${version}" defer></script>` : "",
    version,
  };
  res
    .status(status)
    .set("Cache-Control", "no-store")
    .type("html")
    .send(layout.replace(/{{(\w+)}}/g, (_, key) => values[key]));
}

module.exports = { sendPage };
