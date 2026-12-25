require("dotenv").config();

const path = require("path");
const crypto = require("crypto");
const express = require("express");
const session = require("express-session");
const { rateLimit } = require("express-rate-limit");
const bcrypt = require("bcryptjs");

const { pool, query, transaction, migrate, waitForDatabase } = require("./lib/db");
const DatabaseStore = require("./lib/session-store");
const { sendPage } = require("./lib/pages");
const game = require("./lib/game");

const PORT = process.env.PORT || 3000;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const GUEST_LIFETIME_DAYS = 30;

if (!process.env.SECRET_KEY) {
  console.error("SECRET_KEY is not set");
  process.exit(1);
}

const app = express();
const sessions = new DatabaseStore();

app.disable("x-powered-by");
app.set("trust proxy", 1); // nginx

app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy":
      "default-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
  });
  next();
});

app.use("/public", express.static(path.join(__dirname, "public"), { maxAge: "7d", redirect: false }));
app.use("/public", (req, res) => res.sendStatus(404));

app.use(
  session({
    name: "fishing.sid",
    secret: process.env.SECRET_KEY,
    store: sessions,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", secure: "auto", maxAge: GUEST_LIFETIME_DAYS * DAY },
  })
);
app.use(express.json({ limit: "10kb" }));

const wrap = (handler) => (req, res, next) => handler(req, res, next).catch(next);

// The user is read on every request, so a deleted account or a changed admin
// flag takes effect right away.
app.use(
  wrap(async (req, res, next) => {
    if (req.session.userId) {
      [req.user] = await query("SELECT * FROM users WHERE id = ?", [req.session.userId]);
    }
    next();
  })
);

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireUser(req, res, next) {
  next(req.user ? undefined : new ApiError(401, "Please log in first"));
}

function requireAdmin(req, res, next) {
  if (!req.user) return next(new ApiError(401, "Please log in first"));
  next(req.user.admin ? undefined : new ApiError(403, "Admins only"));
}

const limit = (max, windowMs) =>
  rateLimit({
    windowMs,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts, try again later" },
  });

// Pages

app.get("/", (req, res) => res.redirect("/home"));
app.get("/profile", (req, res) => res.redirect("/mainpage"));
app.get("/home", (req, res) => sendPage(req, res, "home"));
app.get("/docs", (req, res) => sendPage(req, res, "loot"));

for (const name of ["login", "register"]) {
  app.get(`/${name}`, (req, res) => {
    if (req.user && !req.user.is_guest) return res.redirect("/mainpage");
    sendPage(req, res, name);
  });
}

app.get("/mainpage", (req, res) => {
  if (!req.user) return res.redirect("/login");
  sendPage(req, res, "game");
});

app.get("/dashboard", (req, res) => {
  if (!req.user || !req.user.admin) return sendPage(req, res, "denied", req.user ? 403 : 401);
  sendPage(req, res, "dashboard");
});

// Accounts

function logIn(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = userId;
      req.session.save((saveError) => (saveError ? reject(saveError) : resolve()));
    });
  });
}

function logOut(req, res) {
  return new Promise((resolve, reject) => {
    req.session.destroy((error) => {
      if (error) return reject(error);
      res.clearCookie("fishing.sid");
      resolve();
    });
  });
}

function textField(body, name) {
  const value = body && body[name];
  return typeof value === "string" ? value : "";
}

app.post(
  "/api/login",
  limit(20, 15 * MINUTE),
  wrap(async (req, res) => {
    const login = textField(req.body, "login").trim();
    const password = textField(req.body, "password");
    if (!login || !password) throw new ApiError(400, "Fill in both fields");

    const [user] = await query("SELECT * FROM users WHERE (email = ? OR username = ?) AND is_guest = 0", [
      login,
      login,
    ]);
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      throw new ApiError(401, "Wrong username or password");
    }
    await logIn(req, user.id);
    res.json({ ok: true });
  })
);

app.post(
  "/api/guest",
  limit(20, 60 * MINUTE),
  wrap(async (req, res) => {
    if (req.user) return res.json({ ok: true });
    const id = crypto.randomBytes(5).toString("hex");
    const { insertId } = await query(
      "INSERT INTO users (username, email, password_hash, is_guest) VALUES (?, ?, '', 1)",
      [`guest-${id}`, `${id}@guest.invalid`]
    );
    await logIn(req, insertId);
    res.status(201).json({ ok: true });
  })
);

app.post(
  "/api/register",
  limit(20, 60 * MINUTE),
  wrap(async (req, res) => {
    const username = textField(req.body, "username").trim();
    const email = textField(req.body, "email").trim();
    const password = textField(req.body, "password");

    if (!/^[\p{L}\p{N}_.-]{3,20}$/u.test(username)) {
      throw new ApiError(400, "Username needs 3 to 20 letters, numbers, dots, dashes or underscores");
    }
    if (/^guest/i.test(username)) throw new ApiError(400, "Usernames can't start with guest");
    if (email.length > 60 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ApiError(400, "Enter a valid email address");
    }
    // bcrypt ignores everything after 72 bytes
    if (password.length < 8 || Buffer.byteLength(password) > 72) {
      throw new ApiError(400, "Password needs 8 to 72 characters");
    }
    if (req.user && !req.user.is_guest) throw new ApiError(409, "You already have an account");

    const [taken] = await query(
      "SELECT username = ? AS sameName FROM users WHERE username = ? OR email = ? ORDER BY sameName DESC",
      [username, username, email]
    );
    if (taken) throw new ApiError(409, taken.sameName ? "Username is taken" : "Email is already registered");

    const hash = await bcrypt.hash(password, 10);
    let userId;
    try {
      if (req.user) {
        // A guest who signs up keeps everything they caught
        userId = req.user.id;
        await query(
          "UPDATE users SET username = ?, email = ?, password_hash = ?, is_guest = 0 WHERE id = ? AND is_guest = 1",
          [username, email, hash, userId]
        );
      } else {
        ({ insertId: userId } = await query(
          "INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)",
          [username, email, hash]
        ));
      }
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") throw new ApiError(409, "Username or email is taken");
      throw error;
    }
    await logIn(req, userId);
    res.status(201).json({ ok: true });
  })
);

app.post(
  "/api/logout",
  wrap(async (req, res) => {
    await logOut(req, res);
    res.json({ ok: true });
  })
);

app.delete(
  "/api/account",
  limit(20, 15 * MINUTE),
  requireUser,
  wrap(async (req, res) => {
    if (!req.user.is_guest) {
      const matches = await bcrypt.compare(textField(req.body, "password"), req.user.password_hash);
      if (!matches) throw new ApiError(403, "Wrong password");
    }
    await transaction(async (run) => {
      await run("DELETE FROM userItems WHERE user_id = ?", [req.user.id]);
      await run("DELETE FROM users WHERE id = ?", [req.user.id]);
    });
    await logOut(req, res);
    res.json({ ok: true });
  })
);

// Game

async function playerState(userId) {
  const [user] = await query("SELECT * FROM users WHERE id = ?", [userId]);
  if (!user) throw new ApiError(401, "Please log in first");
  const items = await query("SELECT * FROM items ORDER BY id");
  const owned = await query("SELECT item_id, quantity, caught FROM userItems WHERE user_id = ?", [userId]);
  const ownedById = new Map(owned.map((row) => [row.item_id, row]));
  const totalCaught = owned.reduce((sum, row) => sum + row.caught, 0);

  let rank = null;
  if (!user.is_guest && totalCaught) {
    const [{ ahead }] = await query(
      `SELECT COUNT(*) AS ahead FROM (
         SELECT ui.user_id FROM userItems ui JOIN users u ON u.id = ui.user_id
         WHERE u.is_guest = 0
         GROUP BY ui.user_id
         HAVING SUM(ui.caught) > ? OR (SUM(ui.caught) = ? AND ui.user_id < ?)
       ) better`,
      [totalCaught, totalCaught, userId]
    );
    rank = ahead + 1;
  }

  return {
    username: user.username,
    email: user.is_guest ? null : user.email,
    isGuest: Boolean(user.is_guest),
    coins: user.coins,
    totalCaught,
    rank,
    cast: user.bite_at > Date.now() ? { waitMs: user.bite_at - Date.now() } : null,
    biteWindowMs: game.BITE_WINDOW_MS,
    items: game.withChances(items, user.luck_level).map((item) => {
      const { quantity = 0, caught = 0 } = ownedById.get(item.id) || {};
      return { ...item, quantity, caught };
    }),
    enchantments: Object.entries(game.ENCHANTMENTS).map(([key, { name, column, costs, effect }]) => ({
      key,
      name,
      effect,
      level: user[column],
      maxLevel: costs.length,
      cost: costs[user[column]] || null,
    })),
  };
}

app.get(
  "/api/me",
  requireUser,
  wrap(async (req, res) => res.json(await playerState(req.user.id)))
);

app.post(
  "/api/cast",
  requireUser,
  wrap(async (req, res) => {
    const now = Date.now();
    if (req.user.bite_at > now) return res.json({ waitMs: req.user.bite_at - now });

    const [times] = await query("SELECT min_time AS min, max_time AS max FROM timeSettings LIMIT 1");
    const waitMs = game.waitTime(times || game.DEFAULT_TIMES, req.user.lure_level);
    await query("UPDATE users SET bite_at = ? WHERE id = ?", [now + waitMs, req.user.id]);
    res.json({ waitMs });
  })
);

app.post(
  "/api/reel",
  requireUser,
  wrap(async (req, res) => {
    const now = Date.now();
    const biteAt = req.user.bite_at;
    if (!biteAt) throw new ApiError(409, "Cast your line first");

    const result = await transaction(async (run) => {
      // Only one request can use up a cast, so double clicks can't double the loot
      const claim = await run("UPDATE users SET bite_at = NULL WHERE id = ? AND bite_at = ?", [
        req.user.id,
        biteAt,
      ]);
      if (!claim.affectedRows) throw new ApiError(409, "Cast your line first");
      if (now < biteAt) return { result: "early" };
      if (now > biteAt + game.BITE_WINDOW_MS + game.BITE_GRACE_MS) return { result: "late" };

      const item = game.pickItem(await run("SELECT * FROM items"), req.user.luck_level);
      if (!item) throw new Error("No item has a catch chance above zero");
      await run(
        `INSERT INTO userItems (user_id, item_id, quantity, caught) VALUES (?, ?, 1, 1)
         ON DUPLICATE KEY UPDATE quantity = quantity + 1, caught = caught + 1`,
        [req.user.id, item.id]
      );
      return { result: "caught", itemId: item.id };
    });
    res.json({ ...result, state: await playerState(req.user.id) });
  })
);

// Sells one item type, or everything when no itemId is given
app.post(
  "/api/sell",
  requireUser,
  wrap(async (req, res) => {
    const { itemId, quantity } = req.body;
    const sellAll = itemId === undefined;
    if (!sellAll && !(Number.isInteger(itemId) && Number.isInteger(quantity) && quantity > 0)) {
      throw new ApiError(400, "Invalid item or quantity");
    }

    const earned = await transaction(async (run) => {
      const rows = await run(
        `SELECT ui.user_item_id, ui.quantity, i.price FROM userItems ui JOIN items i ON i.id = ui.item_id
         WHERE ui.user_id = ? AND ui.quantity > 0 ${sellAll ? "" : "AND ui.item_id = ?"} FOR UPDATE`,
        [req.user.id, itemId]
      );
      if (!rows.length || (!sellAll && rows[0].quantity < quantity)) {
        throw new ApiError(409, "You don't have that many");
      }
      let coins = 0;
      for (const row of rows) {
        const sold = sellAll ? row.quantity : quantity;
        coins += sold * row.price;
        await run("UPDATE userItems SET quantity = quantity - ? WHERE user_item_id = ?", [sold, row.user_item_id]);
      }
      await run("UPDATE users SET coins = coins + ? WHERE id = ?", [coins, req.user.id]);
      return coins;
    });
    res.json({ earned, state: await playerState(req.user.id) });
  })
);

app.post(
  "/api/enchant",
  requireUser,
  wrap(async (req, res) => {
    const key = textField(req.body, "key");
    if (!Object.hasOwn(game.ENCHANTMENTS, key)) throw new ApiError(400, "Unknown enchantment");
    const { column, costs } = game.ENCHANTMENTS[key];
    const level = req.user[column];
    const cost = costs[level];
    if (!cost) throw new ApiError(409, "Already at the highest level");

    const { affectedRows } = await query(
      `UPDATE users SET coins = coins - ?, ${column} = ${column} + 1
       WHERE id = ? AND ${column} = ? AND coins >= ?`,
      [cost, req.user.id, level, cost]
    );
    if (!affectedRows) throw new ApiError(409, "Not enough coins");
    res.json({ state: await playerState(req.user.id) });
  })
);

app.get(
  "/api/items",
  wrap(async (req, res) => {
    const luck = req.user ? req.user.luck_level : 0;
    const items = await query("SELECT * FROM items ORDER BY id");
    res.json({ luck, items: game.withChances(items, luck) });
  })
);

app.get(
  "/api/leaderboard",
  wrap(async (req, res) => {
    const players = await query(
      `SELECT u.username, SUM(ui.caught) AS caught, COUNT(*) AS found
       FROM users u JOIN userItems ui ON ui.user_id = u.id
       WHERE u.is_guest = 0
       GROUP BY u.id ORDER BY caught DESC, u.id LIMIT 10`
    );
    const [{ itemCount }] = await query("SELECT COUNT(*) AS itemCount FROM items");
    res.json({ players, itemCount });
  })
);

// Admin

app.get(
  "/api/admin/users",
  requireAdmin,
  wrap(async (req, res) => {
    res.json(
      await query(
        `SELECT u.id, u.username, u.email, u.creation_date AS created, u.admin, u.is_guest AS guest, u.coins,
                COALESCE(SUM(ui.caught), 0) AS caught
         FROM users u LEFT JOIN userItems ui ON ui.user_id = u.id
         GROUP BY u.id ORDER BY caught DESC, u.id`
      )
    );
  })
);

app.get(
  "/api/admin/users/:id/items",
  requireAdmin,
  wrap(async (req, res) => {
    res.json(
      await query(
        `SELECT i.name, ui.quantity, ui.caught FROM userItems ui JOIN items i ON i.id = ui.item_id
         WHERE ui.user_id = ? ORDER BY i.id`,
        [req.params.id]
      )
    );
  })
);

app.get(
  "/api/admin/settings",
  requireAdmin,
  wrap(async (req, res) => {
    const [times] = await query("SELECT min_time AS min, max_time AS max FROM timeSettings LIMIT 1");
    res.json(times);
  })
);

app.put(
  "/api/admin/settings",
  requireAdmin,
  wrap(async (req, res) => {
    const { min, max } = req.body;
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0.5 || max > 60 || min > max) {
      throw new ApiError(400, "Use times from 0.5 to 60 seconds, with the shortest first");
    }
    await query("UPDATE timeSettings SET min_time = ?, max_time = ?", [min, max]);
    res.json({ min, max });
  })
);

// Errors

app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));
app.use((req, res) => sendPage(req, res, "notfound", 404));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status || 500;
  if (status >= 500) console.error(error);
  const message = error instanceof ApiError ? error.message : status < 500 ? "Invalid request" : "Something went wrong";
  if (req.path.startsWith("/api/")) return res.status(status).json({ error: message });
  res.status(status).type("text").send(message);
});

async function cleanUp() {
  await sessions.prune();
  const old = `SELECT id FROM users WHERE is_guest = 1
    AND last_update_time < NOW() - INTERVAL ${GUEST_LIFETIME_DAYS} DAY`;
  await transaction(async (run) => {
    const ids = (await run(`${old} FOR UPDATE`)).map((row) => row.id);
    if (!ids.length) return;
    await run("DELETE FROM userItems WHERE user_id IN (?)", [ids]);
    await run("DELETE FROM users WHERE id IN (?)", [ids]);
  });
}

async function start() {
  await waitForDatabase();
  await migrate();
  const runCleanUp = () => cleanUp().catch((error) => console.error("Clean-up failed:", error));
  runCleanUp();
  setInterval(runCleanUp, 60 * MINUTE);

  const server = app.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
  process.on("SIGTERM", () => server.close(() => pool.end(() => process.exit(0))));
}

start().catch((error) => {
  console.error("Could not start:", error);
  process.exit(1);
});
