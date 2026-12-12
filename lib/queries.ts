import "server-only";

import type { FoodRecord, FoodSearchResponse } from "@/lib/food-search-types";
import { buildFinalizedSearchResponse } from "@/lib/build-food-search-response";
import { eachDayOfInterval, format, parseISO } from "date-fns";
import {
  foodRowToNutrientRecord,
  foodRowToRecord,
  foodRecordToNutrients,
  nutrientRecordToSnapshot,
  nutrientsToFoodInsert,
  snapshotToNutrientRecord,
  type FoodNutrientRecord,
} from "@/lib/food-mapper";
import { normalizeFoodNameForLookup } from "@/lib/format-food-name";
import type { FoodNutrients } from "@/lib/gemini";
import {
  DEFAULT_DAILY_GOALS,
  DEFAULT_DAILY_NUTRIENTS,
  type ExtendedNutrientKey,
} from "@/lib/nutrients";
import {
  DEFAULT_DAILY_MEALS,
  type LogEntry,
  type MealType,
} from "@/lib/meals";
import type {
  BuiltMealItemInput,
  MealPreset,
  MealPresetItem,
  MealPresetItemInput,
  RecentFoodItem,
} from "@/lib/presets-types";
import { scaleNutrients, type ScaledNutrients } from "@/lib/scale-nutrients";
import type { DayData } from "@/lib/day-data";
import { all, get, run, transaction } from "@/lib/db";
import type { FoodRow, LogEntryRow, UserGoalsRow } from "@/types/database.types";

const MEAL_TYPES: MealType[] = ["breakfast", "lunch", "dinner", "snacks"];

const EXTENDED_NUTRIENT_KEYS: ExtendedNutrientKey[] = [
  "fiber",
  "sugar",
  "sodium",
  "saturatedFat",
  "cholesterol",
  "potassium",
  "calcium",
  "iron",
];

export type { DayData };

function emptyDayData(
  goals?: UserGoalsRow | null,
): DayData {
  const macroGoals = goals
    ? {
        calories: goals.calories,
        protein: goals.protein_g,
        carbs: goals.carbs_g,
        fat: goals.fat_g,
      }
    : {
        calories: DEFAULT_DAILY_GOALS.calories.goal,
        protein: DEFAULT_DAILY_GOALS.protein.goal,
        carbs: DEFAULT_DAILY_GOALS.carbs.goal,
        fat: DEFAULT_DAILY_GOALS.fat.goal,
      };

  const nutrientGoals = goals
    ? {
        fiber: goals.fiber_g,
        sugar: goals.sugar_g,
        sodium: goals.sodium_mg,
        saturatedFat: goals.saturated_fat_g,
        cholesterol: goals.cholesterol_mg,
        potassium: goals.potassium_mg,
        calcium: goals.calcium_mg,
        iron: goals.iron_mg,
      }
    : {
        fiber: DEFAULT_DAILY_NUTRIENTS.fiber.goal,
        sugar: DEFAULT_DAILY_NUTRIENTS.sugar.goal,
        sodium: DEFAULT_DAILY_NUTRIENTS.sodium.goal,
        saturatedFat: DEFAULT_DAILY_NUTRIENTS.saturatedFat.goal,
        cholesterol: DEFAULT_DAILY_NUTRIENTS.cholesterol.goal,
        potassium: DEFAULT_DAILY_NUTRIENTS.potassium.goal,
        calcium: DEFAULT_DAILY_NUTRIENTS.calcium.goal,
        iron: DEFAULT_DAILY_NUTRIENTS.iron.goal,
      };

  return {
    macros: {
      calories: { current: 0, goal: macroGoals.calories },
      protein: { current: 0, goal: macroGoals.protein },
      carbs: { current: 0, goal: macroGoals.carbs },
      fat: { current: 0, goal: macroGoals.fat },
    },
    nutrients: {
      fiber: { current: 0, goal: nutrientGoals.fiber },
      sugar: { current: 0, goal: nutrientGoals.sugar },
      sodium: { current: 0, goal: nutrientGoals.sodium },
      saturatedFat: { current: 0, goal: nutrientGoals.saturatedFat },
      cholesterol: { current: 0, goal: nutrientGoals.cholesterol },
      potassium: { current: 0, goal: nutrientGoals.potassium },
      calcium: { current: 0, goal: nutrientGoals.calcium },
      iron: { current: 0, goal: nutrientGoals.iron },
    },
    meals: { ...DEFAULT_DAILY_MEALS },
  };
}

function goalsRowToDayDataBase(goals: UserGoalsRow | null): DayData {
  return emptyDayData(goals);
}

function cloneDayData(base: DayData): DayData {
  return {
    macros: {
      calories: { ...base.macros.calories },
      protein: { ...base.macros.protein },
      carbs: { ...base.macros.carbs },
      fat: { ...base.macros.fat },
    },
    nutrients: {
      fiber: { ...base.nutrients.fiber },
      sugar: { ...base.nutrients.sugar },
      sodium: { ...base.nutrients.sodium },
      saturatedFat: { ...base.nutrients.saturatedFat },
      cholesterol: { ...base.nutrients.cholesterol },
      potassium: { ...base.nutrients.potassium },
      calcium: { ...base.nutrients.calcium },
      iron: { ...base.nutrients.iron },
    },
    meals: {
      breakfast: [...base.meals.breakfast],
      lunch: [...base.meals.lunch],
      dinner: [...base.meals.dinner],
      snacks: [...base.meals.snacks],
    },
  };
}

function eachDateIsoInRange(startIso: string, endIso: string): string[] {
  return eachDayOfInterval({
    start: parseISO(startIso),
    end: parseISO(endIso),
  }).map((date) => format(date, "yyyy-MM-dd"));
}

function fillRangeWithEmpty(
  startIso: string,
  endIso: string,
  base: DayData,
): Record<string, DayData> {
  const result: Record<string, DayData> = {};

  for (const iso of eachDateIsoInRange(startIso, endIso)) {
    result[iso] = cloneDayData(base);
  }

  return result;
}

function resolveEntryNutrientSource(
  raw: LogEntryWithFood,
): FoodNutrientRecord | null {
  const fromSnapshot = snapshotToNutrientRecord(
    raw.nutrients_snapshot ? JSON.parse(raw.nutrients_snapshot) : null,
  );
  if (fromSnapshot) {
    return fromSnapshot;
  }

  if (raw.foods) {
    return foodRowToNutrientRecord(raw.foods);
  }

  return null;
}

function aggregateEntriesIntoDayData(
  entries: LogEntryWithFood[],
  base: DayData,
): DayData {
  let dayData = cloneDayData(base);

  for (const raw of entries) {
    const nutrientSource = resolveEntryNutrientSource(raw);
    if (!nutrientSource) {
      continue;
    }

    const scaled = scaleNutrients(
      nutrientSource,
      raw.servings,
      raw.serving_label,
    );
    const logEntry = buildLogEntry(
      raw.id,
      nutrientSource,
      raw.display_name?.trim() || raw.foods?.name || "Unknown food",
      raw.servings,
      raw.serving_label,
      raw.foods?.serving_unit,
    );

    dayData = {
      ...addScaledToTotals(dayData, scaled),
      meals: {
        ...dayData.meals,
        [raw.meal_type]: [...dayData.meals[raw.meal_type], logEntry],
      },
    };
  }

  return dayData;
}

function buildLogEntry(
  entryId: number,
  nutrientSource: FoodNutrientRecord,
  foodName: string,
  servings: number,
  servingLabel: string | null,
  fallbackServingUnit?: string | null,
): LogEntry {
  const scaled = scaleNutrients(
    nutrientSource,
    servings,
    servingLabel,
  );

  return {
    id: String(entryId),
    foodName,
    servings,
    servingLabel: servingLabel ?? fallbackServingUnit ?? nutrientSource.servingUnit,
    calories: Math.round(scaled.calories),
    protein: scaled.protein,
    carbs: scaled.carbs,
    fat: scaled.fat,
  };
}

function addScaledToTotals(
  base: DayData,
  scaled: ScaledNutrients,
): DayData {
  return {
    ...base,
    macros: {
      calories: {
        ...base.macros.calories,
        current: base.macros.calories.current + Math.round(scaled.calories),
      },
      protein: {
        ...base.macros.protein,
        current: base.macros.protein.current + scaled.protein,
      },
      carbs: {
        ...base.macros.carbs,
        current: base.macros.carbs.current + scaled.carbs,
      },
      fat: {
        ...base.macros.fat,
        current: base.macros.fat.current + scaled.fat,
      },
    },
    nutrients: {
      fiber: {
        ...base.nutrients.fiber,
        current:
          base.nutrients.fiber.current + (scaled.fiber ?? 0),
      },
      sugar: {
        ...base.nutrients.sugar,
        current:
          base.nutrients.sugar.current + (scaled.sugar ?? 0),
      },
      sodium: {
        ...base.nutrients.sodium,
        current:
          base.nutrients.sodium.current + (scaled.sodium ?? 0),
      },
      saturatedFat: {
        ...base.nutrients.saturatedFat,
        current:
          base.nutrients.saturatedFat.current +
          (scaled.saturatedFat ?? 0),
      },
      cholesterol: {
        ...base.nutrients.cholesterol,
        current:
          base.nutrients.cholesterol.current +
          (scaled.cholesterol ?? 0),
      },
      potassium: {
        ...base.nutrients.potassium,
        current:
          base.nutrients.potassium.current + (scaled.potassium ?? 0),
      },
      calcium: {
        ...base.nutrients.calcium,
        current:
          base.nutrients.calcium.current + (scaled.calcium ?? 0),
      },
      iron: {
        ...base.nutrients.iron,
        current: base.nutrients.iron.current + (scaled.iron ?? 0),
      },
    },
  };
}

export async function findFoodByName(name: string): Promise<FoodRow | null> {
  const normalized = normalizeFoodNameForLookup(name);
  if (!normalized) {
    return null;
  }

  return get<FoodRow>(
    "SELECT * FROM foods WHERE unicode_lower(name) = ? LIMIT 1",
    normalized,
  );
}

export async function findFoodById(id: number): Promise<FoodRow | null> {
  return get<FoodRow>("SELECT * FROM foods WHERE id = ?", id);
}

export async function searchFoodsByName(
  prefix: string,
  limit = 8,
): Promise<FoodRow[]> {
  const normalized = prefix.toLowerCase().trim();
  if (!normalized) {
    return [];
  }

  return all<FoodRow>(
    "SELECT * FROM foods WHERE instr(unicode_lower(name), ?) = 1 ORDER BY name LIMIT ?",
    normalized,
    limit,
  );
}

export async function getAllCachedFoods(): Promise<FoodRecord[]> {
  return all<FoodRow>("SELECT * FROM foods ORDER BY name COLLATE NOCASE").map(
    foodRowToRecord,
  );
}

function foodNutrientsToRowUpdate(nutrients: FoodNutrients) {
  return {
    serving_size: nutrients.servingSize,
    serving_unit: nutrients.servingUnit,
    calories: nutrients.calories,
    protein: nutrients.protein,
    carbs: nutrients.carbs,
    fat: nutrients.fat,
    fiber: nutrients.fiber,
    sugar: nutrients.sugar,
    sodium: nutrients.sodium,
    saturated_fat: nutrients.saturatedFat,
    trans_fat: nutrients.transFat,
    cholesterol: nutrients.cholesterol,
    potassium: nutrients.potassium,
    calcium: nutrients.calcium,
    iron: nutrients.iron,
  };
}

export async function createCachedFood(
  name: string,
  nutrients: FoodNutrients,
): Promise<FoodRecord> {
  const food = await insertFood(name, nutrients, "manual");
  return foodRowToRecord(food);
}

export async function updateCachedFoodNutrients(
  foodId: number,
  nutrients: FoodNutrients,
): Promise<FoodRecord> {
  return transaction(() => {
    const columns = foodNutrientsToRowUpdate(nutrients);
    const names = Object.keys(columns);
    const data = get<FoodRow>(
      `UPDATE foods SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE id = ? RETURNING *`,
      ...Object.values(columns),
      foodId,
    );
    if (!data) {
      throw new Error("Food not found");
    }

    // Today's entries follow the edit; past days stay frozen.
    run(
      `UPDATE log_entries SET nutrients_snapshot = ?
       WHERE food_id = ? AND log_id IN (SELECT id FROM daily_logs WHERE log_date = ?)`,
      snapshotJson(data),
      foodId,
      format(new Date(), "yyyy-MM-dd"),
    );

    return foodRowToRecord(data);
  });
}

function snapshotJson(food: FoodRow): string {
  return JSON.stringify(nutrientRecordToSnapshot(foodRowToNutrientRecord(food)));
}

export async function insertFood(
  name: string,
  nutrients: FoodNutrients,
  source = "gemini",
): Promise<FoodRow> {
  const insert = nutrientsToFoodInsert(name, nutrients, source);
  const names = Object.keys(insert);

  return get<FoodRow>(
    `INSERT INTO foods (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) RETURNING *`,
    ...Object.values(insert),
  )!;
}

export async function getOrCreateDailyLog(logDate: string): Promise<number> {
  run("INSERT OR IGNORE INTO daily_logs (log_date) VALUES (?)", logDate);
  return get<{ id: number }>(
    "SELECT id FROM daily_logs WHERE log_date = ?",
    logDate,
  )!.id;
}

export async function getGoals(): Promise<UserGoalsRow | null> {
  return get<UserGoalsRow>("SELECT * FROM user_goals ORDER BY id LIMIT 1");
}

const GOAL_COLUMNS = [
  "age",
  "gender",
  "calories",
  "protein_g",
  "carbs_g",
  "fat_g",
  "fiber_g",
  "sugar_g",
  "sodium_mg",
  "saturated_fat_g",
  "cholesterol_mg",
  "potassium_mg",
  "calcium_mg",
  "iron_mg",
] as const;

export async function updateGoals(
  updates: Partial<Pick<UserGoalsRow, (typeof GOAL_COLUMNS)[number]>>,
): Promise<UserGoalsRow> {
  const existing = await getGoals();

  if (!existing) {
    throw new Error("No user goals row found.");
  }

  // Column names come from the allowlist, never from the caller's object keys.
  const names = GOAL_COLUMNS.filter((name) => updates[name] !== undefined);
  const assignments = [...names.map((name) => `${name} = ?`), "updated_at = ?"];

  return get<UserGoalsRow>(
    `UPDATE user_goals SET ${assignments.join(", ")} WHERE id = ? RETURNING *`,
    ...names.map((name) => updates[name]!),
    new Date().toISOString(),
    existing.id,
  )!;
}

type LogEntryWithFood = LogEntryRow & { foods: FoodRow | null };

/** Fetches log entries in creation order, each with its food (if it still exists). */
function entriesWithFoods(
  where: string,
  ...params: (string | number)[]
): LogEntryWithFood[] {
  const entries = all<LogEntryRow>(
    `SELECT * FROM log_entries WHERE ${where} ORDER BY created_at, id`,
    ...params,
  );

  return entries.map((entry) => ({
    ...entry,
    foods:
      entry.food_id === null
        ? null
        : get<FoodRow>("SELECT * FROM foods WHERE id = ?", entry.food_id),
  }));
}

export async function getDayData(logDate: string): Promise<DayData> {
  const goals = await getGoals();
  const dayData = goalsRowToDayDataBase(goals);
  const entries = entriesWithFoods(
    "log_id IN (SELECT id FROM daily_logs WHERE log_date = ?)",
    logDate,
  );

  return aggregateEntriesIntoDayData(entries, dayData);
}

export async function getRangeDayData(
  startIso: string,
  endIso: string,
): Promise<Record<string, DayData>> {
  const goals = await getGoals();
  const baseTemplate = goalsRowToDayDataBase(goals);
  const result = fillRangeWithEmpty(startIso, endIso, baseTemplate);

  const dailyLogs = all<{ id: number; log_date: string }>(
    "SELECT id, log_date FROM daily_logs WHERE log_date BETWEEN ? AND ?",
    startIso,
    endIso,
  );

  for (const log of dailyLogs) {
    const entries = entriesWithFoods("log_id = ?", log.id);
    if (entries.length) {
      result[log.log_date] = aggregateEntriesIntoDayData(entries, baseTemplate);
    }
  }

  return result;
}

function insertLogEntry(
  logId: number,
  food: FoodRow,
  mealType: MealType,
  servings: number,
  servingLabel: string | null,
): number {
  return get<{ id: number }>(
    `INSERT INTO log_entries (log_id, food_id, meal_type, servings, serving_label, nutrients_snapshot)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
    logId,
    food.id,
    mealType,
    servings,
    servingLabel,
    snapshotJson(food),
  )!.id;
}

export async function addLogEntry(
  logDate: string,
  result: FoodSearchResponse,
  mealType: MealType,
): Promise<LogEntry> {
  const logId = await getOrCreateDailyLog(logDate);

  let foodRow: FoodRow;

  if (result.food.id > 0) {
    foodRow = {
      id: result.food.id,
      name: result.food.name,
      serving_size: result.food.servingSize,
      serving_unit: result.food.servingUnit,
      calories: result.food.calories,
      protein: result.food.protein,
      carbs: result.food.carbs,
      fat: result.food.fat,
      fiber: result.food.fiber,
      sugar: result.food.sugar,
      sodium: result.food.sodium,
      saturated_fat: result.food.saturatedFat,
      trans_fat: result.food.transFat,
      cholesterol: result.food.cholesterol,
      potassium: result.food.potassium,
      calcium: result.food.calcium,
      iron: result.food.iron,
      source: result.food.source,
      created_at: result.food.createdAt,
    };
  } else {
    const { food } = await findOrCreateFood(
      result.food.name.toLowerCase().trim(),
      result.food.name,
      foodRecordToNutrients(result.food),
    );
    foodRow = food;
  }

  const entryId = insertLogEntry(
    logId,
    foodRow,
    mealType,
    result.quantity,
    result.servingLabel,
  );

  return buildLogEntry(
    entryId,
    foodRowToNutrientRecord(foodRow),
    result.food.name,
    result.quantity,
    result.servingLabel,
    foodRow.serving_unit,
  );
}

export async function deleteCachedFood(foodId: number): Promise<void> {
  transaction(() => {
    run("DELETE FROM meal_preset_items WHERE food_id = ?", foodId);
    run("DELETE FROM foods WHERE id = ?", foodId);
  });
}

export async function deleteLogEntry(entryId: number): Promise<void> {
  run("DELETE FROM log_entries WHERE id = ?", entryId);
}

export async function updateLogEntryDisplayName(
  entryId: number,
  displayName: string,
): Promise<void> {
  const trimmed = displayName.trim();
  if (!trimmed) {
    throw new Error("Food name cannot be empty");
  }

  run("UPDATE log_entries SET display_name = ? WHERE id = ?", trimmed, entryId);
}

export async function deleteDayLog(logDate: string): Promise<void> {
  run("DELETE FROM daily_logs WHERE log_date = ?", logDate);
}

export async function findOrCreateFood(
  normalizedName: string,
  displayName: string,
  nutrients: FoodNutrients,
): Promise<{ food: FoodRow; cached: boolean }> {
  const existing = await findFoodByName(normalizedName);
  if (existing) {
    return { food: existing, cached: true };
  }

  const food = await insertFood(normalizedName, nutrients);
  return { food, cached: false };
}

export function foodRowToSearchRecord(row: FoodRow) {
  return foodRowToRecord(row);
}

export function buildFoodSearchResponse(
  food: FoodRecord,
  quantity: number,
  unit: string | null,
): FoodSearchResponse {
  return buildFinalizedSearchResponse(food, quantity, unit, true);
}

function uniqueManualFoodName(baseName: string): Promise<string> {
  return resolveUniqueFoodName(baseName.toLowerCase().trim(), baseName);
}

async function resolveUniqueFoodName(
  normalizedName: string,
  displayName: string,
): Promise<string> {
  const existing = await findFoodByName(normalizedName);
  if (!existing) {
    return normalizedName;
  }

  for (let attempt = 1; attempt <= 99; attempt++) {
    const candidate = `${normalizedName} (manual ${attempt})`;
    const taken = await findFoodByName(candidate);
    if (!taken) {
      return candidate;
    }
  }

  throw new Error(`Could not find a unique name for "${displayName}".`);
}

export async function createManualFood(
  name: string,
  nutrients: FoodNutrients,
): Promise<FoodRecord> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error("Food name is required.");
  }

  const uniqueName = await uniqueManualFoodName(trimmed);
  const row = await insertFood(uniqueName, nutrients, "manual");
  return foodRowToRecord(row);
}

export async function persistFoodRecord(record: FoodRecord): Promise<FoodRecord> {
  if (record.id > 0) {
    return record;
  }

  if (record.source === "manual") {
    return createManualFood(record.name, foodRecordToNutrients(record));
  }

  const normalizedName = record.name.toLowerCase().trim();
  const { food } = await findOrCreateFood(
    normalizedName,
    record.name,
    foodRecordToNutrients(record),
  );
  return foodRowToRecord(food);
}

export async function createBuiltMeal(
  name: string,
  mealType: MealType,
  items: BuiltMealItemInput[],
): Promise<MealPreset> {
  if (!items.length) {
    throw new Error("A meal must include at least one item.");
  }

  const presetItems: MealPresetItemInput[] = [];

  for (const item of items) {
    const persisted = await persistFoodRecord(item.food);
    presetItems.push({
      foodId: persisted.id,
      servings: item.quantity,
      servingLabel: item.unit ?? item.food.servingUnit,
    });
  }

  return createMealPreset(name, mealType, presetItems);
}

export async function updateBuiltMeal(
  id: number,
  name: string,
  items: BuiltMealItemInput[],
): Promise<MealPreset> {
  if (!items.length) {
    throw new Error("A meal must include at least one item.");
  }

  if (!get("SELECT id FROM meal_presets WHERE id = ?", id)) {
    throw new Error("Meal preset not found.");
  }

  const presetItems: MealPresetItemInput[] = [];

  for (const item of items) {
    const persisted = await persistFoodRecord(item.food);
    presetItems.push({
      foodId: persisted.id,
      servings: item.quantity,
      servingLabel: item.unit ?? item.food.servingUnit,
    });
  }

  transaction(() => {
    run("UPDATE meal_presets SET name = ? WHERE id = ?", name, id);
    run("DELETE FROM meal_preset_items WHERE preset_id = ?", id);
    insertPresetItems(id, presetItems);
  });

  const presets = await getMealPresets();
  const updated = presets.find((p) => p.id === id);
  if (!updated) {
    throw new Error("Failed to load updated preset.");
  }

  return updated;
}

type RecentLogEntryRow = {
  food_id: number;
  servings: number;
  serving_label: string | null;
  created_at: string;
  foods: FoodRow | null;
};

export async function getRecentFoods(limit = 12): Promise<RecentFoodItem[]> {
  const rows: RecentLogEntryRow[] = all<Omit<RecentLogEntryRow, "foods">>(
    `SELECT food_id, servings, serving_label, created_at FROM log_entries
     WHERE food_id IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 500`,
  ).map((row) => ({
    ...row,
    foods: get<FoodRow>("SELECT * FROM foods WHERE id = ?", row.food_id),
  }));

  const aggregated = new Map<
    number,
    {
      food: FoodRow;
      lastServings: number;
      lastServingLabel: string;
      lastUsedAt: string;
      useCount: number;
    }
  >();

  for (const row of rows) {
    if (!row.foods) continue;

    const existing = aggregated.get(row.food_id);
    if (!existing) {
      aggregated.set(row.food_id, {
        food: row.foods,
        lastServings: row.servings,
        lastServingLabel: row.serving_label ?? row.foods.serving_unit,
        lastUsedAt: row.created_at,
        useCount: 1,
      });
      continue;
    }

    existing.useCount += 1;
  }

  return Array.from(aggregated.values())
    .sort(
      (a, b) =>
        new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime(),
    )
    .slice(0, limit)
    .map((item) => ({
      food: foodRowToRecord(item.food),
      lastServings: item.lastServings,
      lastServingLabel: item.lastServingLabel,
      lastUsedAt: item.lastUsedAt,
      useCount: item.useCount,
    }));
}

type PresetItemWithFood = {
  id: number;
  preset_id: number;
  food_id: number;
  servings: number;
  serving_label: string | null;
  created_at: string;
  foods: FoodRow;
};

type PresetWithItems = {
  id: number;
  name: string;
  meal_type: MealType;
  created_at: string;
  meal_preset_items: PresetItemWithFood[];
};

function buildMealPreset(row: PresetWithItems): MealPreset {
  const items: MealPresetItem[] = (row.meal_preset_items ?? []).map((item) => ({
    id: item.id,
    food: foodRowToRecord(item.foods),
    servings: item.servings,
    servingLabel: item.serving_label ?? item.foods.serving_unit,
  }));

  const totalCalories = items.reduce((sum, item) => {
    const scaled = scaleNutrients(
      foodRowToNutrientRecord({
        id: item.food.id,
        name: item.food.name,
        serving_size: item.food.servingSize,
        serving_unit: item.food.servingUnit,
        calories: item.food.calories,
        protein: item.food.protein,
        carbs: item.food.carbs,
        fat: item.food.fat,
        fiber: item.food.fiber,
        sugar: item.food.sugar,
        sodium: item.food.sodium,
        saturated_fat: item.food.saturatedFat,
        trans_fat: item.food.transFat,
        cholesterol: item.food.cholesterol,
        potassium: item.food.potassium,
        calcium: item.food.calcium,
        iron: item.food.iron,
        source: item.food.source,
        created_at: item.food.createdAt,
      }),
      item.servings,
      item.servingLabel,
    );
    return sum + Math.round(scaled.calories);
  }, 0);

  return {
    id: row.id,
    name: row.name,
    mealType: row.meal_type,
    items,
    totalCalories,
    createdAt: row.created_at,
  };
}

export async function getMealPresets(): Promise<MealPreset[]> {
  const presets = all<Omit<PresetWithItems, "meal_preset_items">>(
    "SELECT * FROM meal_presets ORDER BY created_at DESC, id DESC",
  );

  return presets.map((preset) =>
    buildMealPreset({
      ...preset,
      meal_preset_items: all<Omit<PresetItemWithFood, "foods">>(
        "SELECT * FROM meal_preset_items WHERE preset_id = ? ORDER BY id",
        preset.id,
      ).map((item) => ({
        ...item,
        foods: get<FoodRow>("SELECT * FROM foods WHERE id = ?", item.food_id)!,
      })),
    }),
  );
}

function insertPresetItems(
  presetId: number,
  items: MealPresetItemInput[],
): void {
  for (const item of items) {
    run(
      "INSERT INTO meal_preset_items (preset_id, food_id, servings, serving_label) VALUES (?, ?, ?, ?)",
      presetId,
      item.foodId,
      item.servings,
      item.servingLabel,
    );
  }
}

export async function createMealPreset(
  name: string,
  mealType: MealType,
  items: MealPresetItemInput[],
): Promise<MealPreset> {
  if (!items.length) {
    throw new Error("A preset must include at least one food item.");
  }

  const presetId = transaction(() => {
    const { id } = get<{ id: number }>(
      "INSERT INTO meal_presets (name, meal_type) VALUES (?, ?) RETURNING id",
      name,
      mealType,
    )!;
    insertPresetItems(id, items);
    return id;
  });

  const presets = await getMealPresets();
  const created = presets.find((p) => p.id === presetId);
  if (!created) {
    throw new Error("Failed to load created preset.");
  }

  return created;
}

export async function createMealPresetFromDay(
  name: string,
  logDate: string,
  mealType: MealType,
): Promise<MealPreset> {
  const entries = entriesWithFoods(
    "meal_type = ? AND log_id IN (SELECT id FROM daily_logs WHERE log_date = ?)",
    mealType,
    logDate,
  );

  if (!entries.length) {
    throw new Error(`No ${mealType} items logged on ${logDate}.`);
  }

  const items: MealPresetItemInput[] = entries
    .filter((entry): entry is typeof entry & { food_id: number } =>
      entry.food_id !== null,
    )
    .map((entry) => ({
      foodId: entry.food_id,
      servings: entry.servings,
      servingLabel:
        entry.serving_label ?? entry.foods?.serving_unit ?? "serving",
    }));

  if (!items.length) {
    throw new Error(
      `No ${mealType} items with cached foods logged on ${logDate}.`,
    );
  }

  return createMealPreset(name, mealType, items);
}

export async function deleteMealPreset(id: number): Promise<void> {
  run("DELETE FROM meal_presets WHERE id = ?", id);
}

export async function addPresetToLog(
  logDate: string,
  preset: MealPreset,
  mealType: MealType,
): Promise<LogEntry[]> {
  const logId = await getOrCreateDailyLog(logDate);

  return transaction(() =>
    preset.items.map((item) => {
      const foodRow = {
        id: item.food.id,
        name: item.food.name,
        serving_size: item.food.servingSize,
        serving_unit: item.food.servingUnit,
        calories: item.food.calories,
        protein: item.food.protein,
        carbs: item.food.carbs,
        fat: item.food.fat,
        fiber: item.food.fiber,
        sugar: item.food.sugar,
        sodium: item.food.sodium,
        saturated_fat: item.food.saturatedFat,
        trans_fat: item.food.transFat,
        cholesterol: item.food.cholesterol,
        potassium: item.food.potassium,
        calcium: item.food.calcium,
        iron: item.food.iron,
        source: item.food.source,
        created_at: item.food.createdAt,
      } satisfies FoodRow;
      const entryId = insertLogEntry(
        logId,
        foodRow,
        mealType,
        item.servings,
        item.servingLabel,
      );

      return buildLogEntry(
        entryId,
        foodRowToNutrientRecord(foodRow),
        item.food.name,
        item.servings,
        item.servingLabel,
        foodRow.serving_unit,
      );
    }),
  );
}

export { EXTENDED_NUTRIENT_KEYS, MEAL_TYPES };
