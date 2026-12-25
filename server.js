const express = require("express");
const bodyParser = require("body-parser");
const mysql = require("mysql");
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const cors = require("cors");
const session = require("express-session");
const path = require("path");

env = require("dotenv").config();

const app = express();
app.set("trust proxy", 1); // nginx, needed for rate limits per visitor

app.use(cors());

const port = 3000;

// Middleware

// Parse URL-encoded bodies (as sent by HTML forms)
app.use(bodyParser.urlencoded({ extended: true }));

// Middleware to ensure that only logged-in users can access the main page
app.use(express.static("public", { redirect: false }));

// Parse JSON bodies (as sent by API clients)
app.use(bodyParser.json());

// Serve static files from the public directory
app.use("/public", express.static(path.join(__dirname, "public")));

// MySQL connection pool, it replaces connections that MariaDB closes when idle
const connection = mysql.createPool({
  host: process.env.DATABASE_HOST,
  user: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASSWORD,
  database: process.env.DATABASE,
});

app.use(
  session({
    secret: process.env.SECRET_KEY,
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false }, // Change to true if HTTPS is used
  })
);

connection.query("SELECT 1", (err) => {
  if (err) {
    console.error("Error connecting to MySQL: " + err.stack);
    return;
  }
  console.log("Connected to MySQL");
  createGuest();
});

//Define admin user

// Routes

function send401(res) {
  res.status(401).sendFile(path.join(__dirname, "src", "401page.html"));
}

app.get("/", (req, res) => {
  res.redirect("/home");
});

app.get("/home", (req, res) => {
  res.sendFile(path.join(__dirname, "src", "index.html"));
});
app.get("/register", (req, res) => {
  res.sendFile(path.join(__dirname, "src", "register.html"));
});

app.get("/login", (req, res) => {
  res.sendFile(path.join(__dirname, "src", "login.html"));
});

app.get("/docs", (req, res) => {
  res.sendFile(path.join(__dirname, "src", "docs.html"));
});
app.get("/profile", (req, res) => {
  res.redirect("/mainpage");
});

app.get("/dashboard", (req, res) => {
  if (!req.session || !req.session.admin) {
    send401(res);
    return;
  }
  //Admin only
  res.sendFile(path.join(__dirname, "src", "dashboard.html"));
});

app.get("/mainpage", (req, res) => {
  //use/get?
  if (!req.session || !req.session.userId) {
    send401(res);
    //res.status(401).send("Přístup zamítnut. Prosím přihlašte se.");
    return;
  }
  res.sendFile(path.join(__dirname, "src", "mainpage.html"));
});

//API authentication

const limitAttempts = (limit, minutes) =>
  rateLimit({
    windowMs: minutes * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts, try again later" },
  });

const isText = (value) => typeof value === "string" && value !== "";

app.post("/api/login", limitAttempts(20, 15), (req, res) => {
  const email = req.body.email;
  const password = req.body.password;

  if (!isText(email) || !isText(password)) {
    res.status(400).json({ error: "Fill in both fields" });
    return;
  }

  TryLogin(email, password, req, res);
});

app.get("/api/logout", (req, res) => {
  casts.delete(req.sessionID);
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).send("Chyba při odstraňování session");
    }
    res.redirect("/home");
  });
});

app.post("/api/register", limitAttempts(10, 60), (req, res) => {
  const username = req.body.username;
  const email = req.body.email;
  const password = req.body.password;
  const password2 = req.body.password2;

  if (![username, email, password, password2].every(isText)) {
    res.status(400).json({ error: "All fields are required" }); //400 Bad Request
    return;
  }

  if (password !== password2) {
    res.status(400).json({ error: "Passwords do not match" }); //400 Bad Request
    return;
  }

  if (username.length > 60 || email.length > 60) {
    res.status(400).json({ error: "Name and email can have 60 characters at most" });
    return;
  }

  TryMakeUser(username, email, password, res);
});

app.delete("/api/delete", (req, res) => {
  if (!req.session || !req.session.userId || req.session.username === "guest") {
    send401(res);
    return;
  }
  DeleteUser(req, res);
});

//API endpoints

//Admin only
app.get("/api/users", (req, res) => {
  if (!req.session || !req.session.username || !req.session.admin) {
    send401(res);
    return;
  }

  const selectQuery =
    "SELECT id, username, email, creation_date, last_update_time, admin FROM users";

  connection.query(selectQuery, (error, results, fields) => {
    if (error) {
      res
        .status(500)
        .send("Error retrieving user data from database: " + error.message);
      return;
    }
    res.json(results);
  });
});

//Admin only
app.get("/api/inventory/:userId", (req, res) => {
  if (!req.session || !req.session.username || !req.session.admin) {
    send401(res);
    return;
  }
  const userId = req.params.userId;
  const query = `
    SELECT items.id, items.name, items.category, userItems.quantity 
    FROM userItems
    JOIN items ON userItems.item_id = items.id
    WHERE userItems.user_id = ?
  `;

  connection.query(query, [userId], (err, results) => {
    if (err) {
      console.error(err);
      res.status(500).json({ error: "Database query failed" });
      return;
    }
    res.json(results);
  });
});

app.get("/api/user", (req, res) => {
  if (!req.session || !req.session.username) {
    send401(res);
    return;
  }

  const selectQuery =
    "SELECT id, username, email, creation_date, last_update_time, admin FROM users WHERE id = ?";

  connection.query(
    selectQuery,
    [req.session.userId],
    (error, results, fields) => {
      if (error) {
        res
          .status(500)
          .send("Error retrieving user data from database: " + error.message);
        return;
      }
      res.json(results);
    }
  );
});

app.get("/api/user-check", (req, res) => {
  if (!req.session || !req.session.username) {
    res.json({ logged: "false" });
    return;
  }
  res.json({ logged: "true" });
});

app.get("/api/inventory", (req, res) => {
  if (!req.session || !req.session.username) {
    send401(res);
    return;
  }
  const selectQuery = "SELECT * FROM userItems WHERE user_id = ?";
  connection.query(
    selectQuery,
    [req.session.userId],
    (error, results, fields) => {
      if (error) {
        res
          .status(500)
          .send(
            "Error retrieving inventory data from database: " + error.message
          );
        return;
      }
      res.json(results);
    }
  );
});

app.get("/api/user-items", (req, res) => {
  const query = `
    SELECT u.username, SUM(ui.quantity) as totalItems
    FROM users u
    JOIN userItems ui ON u.id = ui.user_id
    GROUP BY u.id
    ORDER BY ui.item_id;
  `;
  connection.query(query, (error, results) => {
    if (error) {
      res
        .status(500)
        .send("Error retrieving leaderboard from database: " + error.message);
      return;
    }
    res.json(results);
  });
});

app.get("/api/items", (req, res) => {
  const selectQuery = "SELECT * FROM items";
  connection.query(selectQuery, (error, results, fields) => {
    if (error) {
      res
        .status(500)
        .send("Error retrieving item data from database: " + error.message);
      return;
    }
    res.json(results);
  });
});

// Random time between 5 to 30 seconds
//return Math.floor(Math.random() * (30000 - 5000 + 1)) + 5000;

// Random time between 5 to 15 seconds
//return Math.floor(Math.random() * (15000 - 5000 + 1)) + 5000;

app.post("/api/update-settings", (req, res) => {
  if (!req.session || !req.session.admin) {
    send401(res);
    return;
  }

  const minTime = parseFloat(req.body.minTime);
  const maxTime = parseFloat(req.body.maxTime);

  if (!(minTime >= 0) || !(maxTime >= 0)) {
    res.status(400).json({ message: "Invalid request" });
    return;
  }

  if (minTime >= maxTime) {
    res.status(400).json({ message: "Min time must be lower than max time" });
    return;
  }

  const updateQuery = "UPDATE timeSettings SET min_time = ?, max_time = ?";
  connection.query(updateQuery, [minTime, maxTime], (error) => {
    if (error) {
      res.status(500).json({ message: "Internal server error" });
      return;
    }
    res.json({ message: "Settings updated successfully" });
  });
});

app.get("/api/settings", (req, res) => {
  if (!req.session || !req.session.admin) {
    res.status(401).json({ message: "Unauthorized" });
    return;
  }

  const selectQuery = "SELECT min_time, max_time FROM timeSettings";
  connection.query(selectQuery, (error, results, fields) => {
    if (error) {
      res.status(500).json({ message: "Internal server error" });
      return;
    }
    if (results.length === 0) {
      const insertQuery =
        "INSERT INTO timeSettings (min_time, max_time) VALUES (?, ?)";
      connection.query(insertQuery, [3, 5], (error) => {
        if (error) {
          res.status(500).json({ message: "Internal server error" });
          return;
        }
        res.json({ min_time: 3, max_time: 5 });
      });
    } else {
      res.json(results[0]);
    }
  });
});

function getRandomTime() {
  return new Promise((resolve, reject) => {
    // Retrieve times from database table settings
    const selectQuery = "SELECT min_time, max_time FROM timeSettings";
    connection.query(selectQuery, (error, results, fields) => {
      if (error) {
        console.error("Failed to retrieve times from database");
        reject(error);
        return;
      }

      const { min_time: minTime, max_time: maxTime } = results[0] || {
        min_time: 3,
        max_time: 5,
      };

      // Generate random time between minTime and maxTime
      const randomTime =
        Math.floor(Math.random() * (maxTime * 1000 - minTime * 1000 + 1)) +
        minTime * 1000;
      resolve(randomTime);
    });
  });
}

// Lines in the water: session ID -> { startTime, randomTime }. Taking a cast out
// of here is instant, so parallel requests can't catch twice with one cast.
const casts = new Map();

app.get("/api/catch", (req, res) => {
  if (!req.session || !req.session.username) {
    send401(res);
    return;
  }

  const cast = casts.get(req.sessionID);
  if (!cast) {
    res.status(400).json({ message: "You must start fishing first." });
    return;
  }

  if (Date.now() - cast.startTime < cast.randomTime) {
    res.status(429).json({
      message:
        "You have cast your line too quickly! Please wait a moment before fishing again.",
    });
    return;
  }

  casts.delete(req.sessionID);

  const selectQuery = "SELECT * FROM items";
  connection.query(selectQuery, (error, results, fields) => {
    const selectedItem = error ? null : selectItemByDropRate(results);

    if (!selectedItem) {
      casts.set(req.sessionID, cast);
      res.status(500).json({ message: "Error selecting an item, try again" });
      return;
    }

    // Insert or update the selected item in the userItems table
    addUserItem(req.session.userId, selectedItem.id, 1, (err) => {
      if (err) {
        console.error("Error saving caught item: " + err.message);
        casts.set(req.sessionID, cast);
        res.status(500).json({ message: "Error saving your catch, try again" });
        return;
      }

      res.json(selectedItem);
    });
  });
});

app.get("/api/start-fishing", async (req, res) => {
  if (!req.session || !req.session.username) {
    send401(res);
    return;
  }
  // Already fishing, for example after a page reload: return the remaining time
  const cast = casts.get(req.sessionID);
  if (cast) {
    const remaining = cast.startTime + cast.randomTime - Date.now();
    res.json({ randomTime: Math.max(0, remaining) });
    return;
  }

  try {
    const randomTime = await getRandomTime();
    casts.set(req.sessionID, { startTime: Date.now(), randomTime });
    res.json({ randomTime });
  } catch (error) {
    res.status(500).json({ message: "Internal server error" });
  }
});

function addUserItem(userId, itemId, quantity, callback) {
  const updateQuery =
    "UPDATE userItems SET quantity = quantity + ? WHERE user_id = ? AND item_id = ?";
  const update = (done) =>
    connection.query(updateQuery, [quantity, userId, itemId], done);

  update((err, result) => {
    if (err || result.affectedRows > 0) {
      return callback(err);
    }
    // Item does not exist, insert a new row
    const insertQuery =
      "INSERT INTO userItems (user_id, item_id, quantity) VALUES (?, ?, ?)";
    connection.query(insertQuery, [userId, itemId, quantity], (insertErr) => {
      // Someone else on the same account just added it
      if (insertErr && insertErr.code === "ER_DUP_ENTRY") {
        return update(callback);
      }
      callback(insertErr);
    });
  });
}

function selectItemByDropRate(items) {
  const totalDropRate = items.reduce((acc, item) => {
    const chance = parseFloat(item.unenchanted_chance);
    if (isNaN(chance)) {
      console.error("Invalid drop rate for item:", item);
      return acc;
    }
    return acc + chance;
  }, 0);

  if (totalDropRate === 0) {
    console.error("Total drop rate is zero, no items to select.");
    return null;
  }

  let random = Math.random() * totalDropRate;

  for (const item of items) {
    const chance = parseFloat(item.unenchanted_chance);
    if (isNaN(chance)) {
      continue; // Skip items with invalid drop rates
    }
    if (random < chance) {
      return item;
    }
    random -= chance;
  }

  console.error("Failed to select item after iterating all items.");
  return null; // In case something goes wrong
}

//Auth Functions

function TryLogin(email, password, req, res) {
  const selectQuery = "SELECT * FROM users WHERE email = ? || username = ?";
  connection.query(selectQuery, [email, email], (error, results, fields) => {
    if (error) {
      console.error("Login failed: " + error.message);
      res.status(500).json({ error: "Database error, try again later" });
      return;
    }
    if (results.length === 0) {
      res.status(401).json({ error: "User doesn't exist" });
      return;
    }
    const user = results[0];
    bcrypt.compare(password, user.password_hash, (err, isMatch) => {
      if (err) {
        res.status(500).json({ error: "Something went wrong, try again" });
        return;
      }
      if (!isMatch) {
        res.status(401).json({ error: "Wrong password" });
        return;
      }
      // Set user session details
      req.session.userId = user.id;
      req.session.username = user.username;
      req.session.admin = user.admin === 1;
      res.status(200).send("User logged in successfully");
    });
  });
}

function TryMakeUser(username, email, password, res) {
  connection.query(
    "SELECT * FROM users WHERE username = ? OR email = ?",
    [username, email],
    (error, results, fields) => {
      if (error) {
        console.error("Registration failed: " + error.message);
        res.status(500).json({ error: "Database error, try again later" });
        return;
      }
      if (results.length > 0) {
        const existingUser = results[0];
        if (
          existingUser.username === username &&
          existingUser.email === email
        ) {
          res.status(409).json({ error: "Username and email already exist" });
        } else if (existingUser.username === username) {
          res.status(409).json({ error: "Username already exists" });
        } else {
          res.status(409).json({ error: "Email already exists" });
        }
        return;
      } else {
        CreateUser(username, email, password, res);
      }
    }
  );
}

function CreateUser(username, email, password, res) {
  const saltRounds = 10;
  bcrypt.hash(password, saltRounds, (err, hash) => {
    if (err) {
      res.status(500).json({ error: "Something went wrong, try again" });
      console.log("Chyba při šifrování hesla: " + err.message);
      return;
    }
    const insertQuery =
      "INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)";
    connection.query(
      insertQuery,
      [username, email, hash],
      (error, results, fields) => {
        if (error && error.code === "ER_DUP_ENTRY") {
          res.status(409).json({ error: "Username or email already exists" });
          return;
        }
        if (error) {
          console.error("Creating user failed: " + error.message);
          res.status(500).json({ error: "Database error, try again later" });
          return;
        }
        res.status(201).send("User created successfully");
      }
    );
  });
}

function DeleteUser(req, res) {
  console.log("Delete request received");
  const userId = req.session.userId;

  if (!userId) {
    console.log("session ID invalid");
    res.status(400).send("Invalid session ID");
    return;
  }

  // Delete all items from userItems table with user_id = userId
  const deleteQueryItems = "DELETE FROM userItems WHERE user_id = ?";
  connection.query(deleteQueryItems, [userId], (error, results, fields) => {
    if (error) {
      res
        .status(500)
        .send("Database error while deleting user items: " + error.message);
      console.log("Database error while deleting user items: " + error.message);
      return;
    }

    console.log("User items deleted successfully");

    const deleteQuery = "DELETE FROM users WHERE id = ?";

    connection.query(deleteQuery, [userId], (error, results, fields) => {
      if (error) {
        res
          .status(500)
          .send("Database error while deleting user: " + error.message);
        console.log("Database error while deleting user: " + error.message);
        return;
      }

      if (results.affectedRows === 0) {
        res.status(404).send("User not found");
        console.log("User not found id: " + userId);
        return;
      }

      casts.delete(req.sessionID);
      req.session.destroy((err) => {
        if (err) {
          return res.status(500).send("Chyba při odstraňování session");
        }
        res.sendStatus(200);
      });

      console.log("User deleted successfully");
    });
  });
}

// "Play as guest" logs in as guest / guest, so that account has to exist
function createGuest() {
  const insertQuery = `INSERT INTO users (username, email, password_hash)
    SELECT 'guest', 'guest@guest.invalid', ? FROM DUAL
    WHERE NOT EXISTS (SELECT 1 FROM users WHERE username = 'guest')`;
  connection.query(insertQuery, [bcrypt.hashSync("guest", 10)], (error) => {
    if (error) console.error("Error creating guest: " + error.message);
  });
}

// Errors, such as invalid JSON in a request
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 ? "Something went wrong, try again" : "Invalid request",
  });
});

// Start server
app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});
