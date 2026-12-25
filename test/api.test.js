const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { spawn } = require("node:child_process");

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;
const enabled = (process.env.DATABASE || "").endsWith("_test");

function client() {
  let cookie = "";
  return async (method, url, body) => {
    const response = await fetch(BASE + url, {
      method,
      redirect: "manual",
      headers: { cookie, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    const [set] = response.headers.getSetCookie();
    if (set) cookie = set.split(";")[0];
    const text = await response.text();
    let data = text;
    try {
      data = JSON.parse(text);
    } catch {}
    return { status: response.status, data, location: response.headers.get("location") };
  };
}

test("api", { skip: !enabled && "needs a database named *_test" }, async (t) => {
  const { query, pool, migrate } = require("../lib/db");
  const server = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT, SECRET_KEY: "test" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => {
    server.kill();
    pool.end();
  });
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (data) => String(data).includes("Listening") && resolve());
    server.on("exit", () => reject(new Error("Server did not start")));
  });
  await query("DELETE FROM userItems");
  await query("DELETE FROM users");
  await query("UPDATE timeSettings SET min_time = 0.5, max_time = 0.5");

  const alice = client();
  const account = { username: "alice", email: "alice@example.com", password: "correct horse" };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const bite = async (who) => sleep((await who("POST", "/api/cast")).data.waitMs + 20);

  await t.test("pages and API need a login", async () => {
    const anyone = client();
    assert.equal((await anyone("GET", "/home")).status, 200);
    assert.equal((await anyone("GET", "/mainpage")).location, "/login");
    assert.equal((await anyone("GET", "/dashboard")).status, 401);
    assert.equal((await anyone("GET", "/api/me")).status, 401);
    assert.equal((await anyone("GET", "/api/admin/users")).status, 401);
    assert.equal((await anyone("GET", "/nope")).status, 404);
  });

  await t.test("a guest can fish and keep the catch after signing up", async () => {
    assert.equal((await alice("POST", "/api/guest")).status, 201);
    await bite(alice);
    assert.equal((await alice("POST", "/api/reel")).data.result, "caught");
    assert.equal((await client()("GET", "/api/leaderboard")).data.players.length, 0);

    assert.equal((await alice("POST", "/api/register", { ...account, username: "<b>x</b>" })).status, 400);
    assert.equal((await alice("POST", "/api/register", { ...account, password: "short" })).status, 400);
    assert.equal((await alice("POST", "/api/register", account)).status, 201);
    const me = (await alice("GET", "/api/me")).data;
    assert.deepEqual([me.isGuest, me.totalCaught, me.rank], [false, 1, 1]);
    assert.equal((await client()("POST", "/api/register", account)).status, 409);
  });

  await t.test("one bite gives one item, even with parallel requests", async () => {
    await bite(alice);
    const replies = await Promise.all(Array.from({ length: 8 }, () => alice("POST", "/api/reel")));
    assert.equal(replies.filter((reply) => reply.data.result === "caught").length, 1);
    assert.equal((await alice("GET", "/api/me")).data.totalCaught, 2);
  });

  await t.test("early and late reels catch nothing", async () => {
    assert.equal((await alice("POST", "/api/reel")).status, 409);
    await alice("POST", "/api/cast");
    assert.equal((await alice("POST", "/api/reel")).data.result, "early");
    await query("UPDATE users SET bite_at = ?", [Date.now() - 6000]);
    assert.equal((await alice("POST", "/api/reel")).data.result, "late");
  });

  await t.test("a running cast survives a reload", async () => {
    const { waitMs } = (await alice("POST", "/api/cast")).data;
    assert.ok((await alice("GET", "/api/me")).data.cast.waitMs <= waitMs);
    assert.ok((await alice("POST", "/api/cast")).data.waitMs <= waitMs);
    await alice("POST", "/api/reel");
  });

  await t.test("selling pays once and keeps the collection", async () => {
    await query("UPDATE userItems SET quantity = 0");
    await query(
      `INSERT INTO userItems (user_id, item_id, quantity, caught) SELECT u.id, i.id, 3, 3 FROM users u, items i
       WHERE i.name = 'Axolotl' ON DUPLICATE KEY UPDATE quantity = 3, caught = 3`
    );
    const axolotl = (await alice("GET", "/api/me")).data.items.find((item) => item.name === "Axolotl");
    for (const quantity of [4, 0, -1, 1.5, "1"]) {
      assert.ok((await alice("POST", "/api/sell", { itemId: axolotl.id, quantity })).status >= 400);
    }
    assert.equal((await alice("POST", "/api/sell", { itemId: axolotl.id, quantity: 1 })).data.earned, 500);
    const replies = await Promise.all([alice("POST", "/api/sell", {}), alice("POST", "/api/sell", {})]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409]);
    const me = (await alice("GET", "/api/me")).data;
    assert.equal(me.coins, 1500);
    assert.equal(me.items.find((item) => item.id === axolotl.id).caught, 3);
  });

  await t.test("enchantments cost coins and stop at the maximum", async () => {
    const replies = await Promise.all([
      alice("POST", "/api/enchant", { key: "luck" }),
      alice("POST", "/api/enchant", { key: "luck" }),
    ]);
    assert.ok(replies.some((reply) => reply.status === 200));
    let me = (await alice("GET", "/api/me")).data;
    const level = me.enchantments[0].level;
    assert.equal(me.coins, 1500 - [0, 100, 500][level]);
    assert.equal((await alice("POST", "/api/enchant", { key: "constructor" })).status, 400);
    await query("UPDATE users SET coins = 5, luck_level = 2");
    assert.equal((await alice("POST", "/api/enchant", { key: "luck" })).status, 409);
    await query("UPDATE users SET coins = 5000, luck_level = 3");
    assert.equal((await alice("POST", "/api/enchant", { key: "luck" })).status, 409);
  });

  await t.test("bad requests get a clean answer", async () => {
    const response = await fetch(`${BASE}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{broken",
    });
    assert.equal(response.status, 400);
    assert.equal((await client()("POST", "/api/login", { login: { a: 1 }, password: 1 })).status, 400);
  });

  await t.test("admin rights come from the database", async () => {
    assert.equal((await alice("GET", "/api/admin/users")).status, 403);
    await query("UPDATE users SET admin = 1");
    assert.equal((await alice("GET", "/api/admin/users")).status, 200);
    assert.equal((await alice("PUT", "/api/admin/settings", { min: 9, max: 10 })).status, 200);
    assert.equal((await alice("PUT", "/api/admin/settings", { min: 10, max: 9 })).status, 400);
  });

  await t.test("the server survives losing its database connections", async () => {
    const rows = await query("SHOW PROCESSLIST");
    const [{ me }] = await query("SELECT CONNECTION_ID() AS me");
    for (const { Id } of rows) if (Id !== me) await query("KILL ?", [Id]).catch(() => {});
    await sleep(200);
    assert.equal((await alice("GET", "/api/me")).status, 200);
  });

  await t.test("deleting an account needs the password and ends its sessions", async () => {
    const phone = client();
    assert.equal((await phone("POST", "/api/login", { login: "alice", password: "wrong" })).status, 401);
    assert.equal((await phone("POST", "/api/login", { login: "alice", password: account.password })).status, 200);
    assert.equal((await alice("DELETE", "/api/account", { password: "wrong" })).status, 403);
    assert.equal((await alice("DELETE", "/api/account", { password: account.password })).status, 200);
    assert.equal((await client()("POST", "/api/register", { ...account, username: "bob" })).status, 201);
    assert.equal((await phone("GET", "/api/me")).status, 401);
  });

  await t.test("migrating again changes nothing", migrate);
});
