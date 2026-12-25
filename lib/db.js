const mysql = require("mysql");
const { promisify } = require("util");
const { ITEMS, DEFAULT_TIMES } = require("./game");

// A pool replaces dropped connections. A single connection used to take the
// whole app down whenever MariaDB closed it for being idle.
const pool = mysql.createPool({
  host: process.env.DATABASE_HOST,
  port: process.env.DATABASE_PORT || 3306,
  user: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASSWORD,
  database: process.env.DATABASE,
  charset: "utf8mb4",
  connectionLimit: 10,
});

const query = promisify(pool.query).bind(pool);

async function transaction(work) {
  const connection = await promisify(pool.getConnection).call(pool);
  const run = promisify(connection.query).bind(connection);
  try {
    await run("START TRANSACTION");
    const result = await work(run);
    await run("COMMIT");
    connection.release();
    return result;
  } catch (error) {
    // Closing the connection also rolls back, even if it is already broken.
    connection.destroy();
    throw error;
  }
}

async function addUniqueIndex(table, name, columns) {
  try {
    await query(`ALTER TABLE ${table} ADD UNIQUE INDEX IF NOT EXISTS ${name} (${columns})`);
  } catch (error) {
    if (error.code !== "ER_DUP_ENTRY") throw error;
    console.error(`Skipped unique index ${name}: ${table} has duplicate rows`);
  }
}

// Creates the schema, or brings an older one up to date. It only adds things
// and is safe to run on every start.
async function migrate() {
  await query(`CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(60) NOT NULL,
    email VARCHAR(60) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    creation_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    admin BOOL NOT NULL DEFAULT FALSE
  )`);
  await query(`CREATE TABLE IF NOT EXISTS items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(25) NOT NULL,
    category VARCHAR(25) NOT NULL,
    unenchanted_chance FLOAT NOT NULL
  )`);
  await query(`CREATE TABLE IF NOT EXISTS userItems (
    user_item_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    item_id INT NOT NULL,
    quantity INT NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (item_id) REFERENCES items(id)
  )`);
  await query(`CREATE TABLE IF NOT EXISTS timeSettings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    min_time FLOAT NOT NULL,
    max_time FLOAT NOT NULL
  )`);
  await query(`CREATE TABLE IF NOT EXISTS sessions (
    sid VARCHAR(128) PRIMARY KEY,
    expires BIGINT NOT NULL,
    data TEXT NOT NULL,
    INDEX (expires)
  )`);

  await query(`ALTER TABLE users
    ADD COLUMN IF NOT EXISTS is_guest BOOL NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS coins INT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS luck_level TINYINT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS lure_level TINYINT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS bite_at BIGINT NULL`);
  await query("ALTER TABLE items ADD COLUMN IF NOT EXISTS price INT UNSIGNED NULL");
  // quantity goes down when items are sold, caught never does
  await query("ALTER TABLE userItems ADD COLUMN IF NOT EXISTS caught INT NULL");
  await query("UPDATE userItems SET caught = quantity WHERE caught IS NULL");

  const [{ itemCount }] = await query("SELECT COUNT(*) AS itemCount FROM items");
  if (!itemCount) {
    await query("INSERT INTO items (name, category, unenchanted_chance, price) VALUES ?", [
      ITEMS.map((item) => [item.name, item.category, item.chance, item.price]),
    ]);
  }
  for (const item of ITEMS) {
    await query("UPDATE items SET price = ? WHERE name = ? AND price IS NULL", [item.price, item.name]);
  }
  await query("UPDATE items SET price = 1 WHERE price IS NULL");

  const [{ timeCount }] = await query("SELECT COUNT(*) AS timeCount FROM timeSettings");
  if (!timeCount) {
    await query("INSERT INTO timeSettings (min_time, max_time) VALUES (?, ?)", [
      DEFAULT_TIMES.min,
      DEFAULT_TIMES.max,
    ]);
  }

  // Two catches at once used to be able to create the same row twice
  await transaction(async (run) => {
    await run(`UPDATE userItems a
      JOIN (SELECT MIN(user_item_id) AS keep_id, SUM(quantity) AS quantity, SUM(caught) AS caught
            FROM userItems GROUP BY user_id, item_id HAVING COUNT(*) > 1) d
        ON a.user_item_id = d.keep_id
      SET a.quantity = d.quantity, a.caught = d.caught`);
    await run(`DELETE a FROM userItems a
      JOIN userItems b ON a.user_id = b.user_id AND a.item_id = b.item_id
      WHERE a.user_item_id > b.user_item_id`);
  });
  await addUniqueIndex("userItems", "user_item", "user_id, item_id");
  await addUniqueIndex("users", "username", "username");
}

async function waitForDatabase(attempts = 30) {
  for (let left = attempts; ; left--) {
    try {
      return await query("SELECT 1");
    } catch (error) {
      if (left <= 1) throw error;
      console.log(`Waiting for the database (${error.code})`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

module.exports = { pool, query, transaction, migrate, waitForDatabase };
