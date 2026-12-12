-- Trackros SQLite schema. Safe to re-run: applied every time the database is opened.

CREATE TABLE IF NOT EXISTS foods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  serving_size REAL NOT NULL CHECK (serving_size > 0),
  serving_unit TEXT NOT NULL,
  calories REAL NOT NULL CHECK (calories >= 0),
  protein REAL NOT NULL CHECK (protein >= 0),
  carbs REAL NOT NULL CHECK (carbs >= 0),
  fat REAL NOT NULL CHECK (fat >= 0),
  fiber REAL CHECK (fiber >= 0),
  sugar REAL CHECK (sugar >= 0),
  sodium REAL CHECK (sodium >= 0),
  saturated_fat REAL,
  trans_fat REAL,
  cholesterol REAL,
  potassium REAL,
  calcium REAL,
  iron REAL,
  source TEXT NOT NULL DEFAULT 'gemini',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS daily_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  log_date TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Log entries survive food deletion; nutrients are frozen in nutrients_snapshot (JSON).
CREATE TABLE IF NOT EXISTS log_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  log_id INTEGER NOT NULL REFERENCES daily_logs (id) ON DELETE CASCADE,
  food_id INTEGER REFERENCES foods (id) ON DELETE SET NULL,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snacks')),
  servings REAL NOT NULL DEFAULT 1 CHECK (servings > 0),
  serving_label TEXT,
  display_name TEXT,
  nutrients_snapshot TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS log_entries_log_id_idx ON log_entries (log_id);
CREATE INDEX IF NOT EXISTS log_entries_food_id_idx ON log_entries (food_id);

CREATE TABLE IF NOT EXISTS meal_presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snacks')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS meal_preset_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  preset_id INTEGER NOT NULL REFERENCES meal_presets (id) ON DELETE CASCADE,
  food_id INTEGER NOT NULL REFERENCES foods (id) ON DELETE RESTRICT,
  servings REAL NOT NULL DEFAULT 1 CHECK (servings > 0),
  serving_label TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS meal_preset_items_preset_id_idx ON meal_preset_items (preset_id);
CREATE INDEX IF NOT EXISTS meal_preset_items_food_id_idx ON meal_preset_items (food_id);

CREATE TABLE IF NOT EXISTS user_goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  age INTEGER NOT NULL DEFAULT 25 CHECK (age BETWEEN 1 AND 120),
  gender TEXT NOT NULL DEFAULT 'male' CHECK (gender IN ('male', 'female')),
  calories REAL NOT NULL DEFAULT 2000 CHECK (calories >= 0),
  protein_g REAL NOT NULL DEFAULT 150 CHECK (protein_g >= 0),
  carbs_g REAL NOT NULL DEFAULT 250 CHECK (carbs_g >= 0),
  fat_g REAL NOT NULL DEFAULT 65 CHECK (fat_g >= 0),
  fiber_g REAL NOT NULL DEFAULT 30,
  sugar_g REAL NOT NULL DEFAULT 50,
  sodium_mg REAL NOT NULL DEFAULT 2300,
  saturated_fat_g REAL NOT NULL DEFAULT 20,
  cholesterol_mg REAL NOT NULL DEFAULT 300,
  potassium_mg REAL NOT NULL DEFAULT 3500,
  calcium_mg REAL NOT NULL DEFAULT 1000,
  iron_mg REAL NOT NULL DEFAULT 18,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Seed the single goals row.
INSERT INTO user_goals (age) SELECT 25 WHERE NOT EXISTS (SELECT 1 FROM user_goals);
