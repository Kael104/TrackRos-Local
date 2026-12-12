# Trackros (local)

Macro and nutrient tracker that runs on your own computer: the same app as
[TrackRos](https://github.com/Kael104/TrackRos), with a SQLite file in place of
Supabase and no hosting.

## Setup

Needs [Node.js](https://nodejs.org/) 22.13 or newer.

```powershell
npm install
```

```powershell
Copy-Item .env.example .env.local
```

Put your Gemini API key in `.env.local`. It is only used to look up foods that
are not saved yet; everything else works offline.

## Run

```powershell
npm run build
```

```powershell
npm start
```

Open http://localhost:3000. Use `npm run dev` instead while changing code.

The server listens on this computer only, so there is no login.

## Your data

Everything is in `data/trackros.db`, which is not committed. To back it up, stop
the app and copy the `data` folder.

## Import from Supabase (one time)

Fill in `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, then:

```powershell
npm run import:supabase
```

It only reads from Supabase. If the local database already has data it stops;
add `-- --replace` to overwrite it (a backup is written to `data/` first).
Afterwards, remove the two Supabase values from `.env.local`.

## Tests

```powershell
npm test
```
