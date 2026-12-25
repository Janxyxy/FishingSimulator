# Fishing Simulator

<img src="/public/images/banner.jpg" height="300">

A web game based on fishing in Minecraft: [fishing.janxyxy.eu](https://fishing.janxyxy.eu)

- Cast your line, wait for a bite and reel in before the fish gets away
- Sell your catch for coins
- Buy Luck of the Sea (more treasure, less junk) and Lure (shorter wait)
- Find all 23 items and climb the leaderboard
- Play as a guest and sign up later without losing anything

Built with Node.js, Express, MariaDB and plain HTML, CSS and JavaScript. There is no build step.

## Members

- Janxyxy (frontend + backend)
- Jirka (design of frontend + helping with backend)

## Setup

Copy `.env.example` to `.env` and fill in the two empty values.

With Docker:

```
docker compose up --build
```

Without Docker, with Node.js 24 and your own MariaDB:

```
npm install
npm run dev
```

Both run on http://localhost:3000. The app creates the tables and items on the first start, and adds whatever is missing to an older database.

## Tests

```
npm test
```

The API tests need an empty database whose name ends in `_test`. Without one they are skipped.

```
DATABASE=fishing_test DATABASE_HOST=127.0.0.1 DATABASE_USER=... DATABASE_PASSWORD=... npm test
```

## Code

| Path | What's there |
|---|---|
| `server.js` | Pages and API |
| `lib/game.js` | Items, prices, chances and enchantments |
| `lib/db.js` | Connection pool and schema |
| `lib/session-store.js` | Sessions in the database |
| `views/` | Page contents, wrapped in `layout.html` |
| `public/` | CSS, browser JavaScript, images and sounds |
| `tools/render-scenes.js` | Voxel ray tracer that renders the lake scenes, banner, 401 picture, bobber and icon |

## Admin

Admins can set the bite times and look at users and their inventories at `/dashboard`. To make someone an admin:

```sql
UPDATE users SET admin = 1 WHERE username = 'name';
```

Guests who haven't played for 30 days are deleted automatically.
