// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it, vi } from "vitest";

import type { FoodNutrients } from "@/lib/gemini";

vi.mock("server-only", () => ({}));
process.env.TRACKROS_DB = ":memory:";

const q = await import("@/lib/queries");
const { importFromSupabase } = await import("@/scripts/import-supabase.mjs");

const egg: FoodNutrients = {
  servingSize: 1,
  servingUnit: "piece",
  calories: 70,
  protein: 6,
  carbs: 1,
  fat: 5,
  fiber: null,
  sugar: null,
  sodium: 70,
  saturatedFat: null,
  transFat: null,
  cholesterol: 185,
  potassium: null,
  calcium: null,
  iron: null,
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "trackros-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("local queries", () => {
  it("logs, aggregates, edits and deletes food", async () => {
    const food = await q.createManualFood("ñame EGG", egg);
    expect((await q.findFoodByName("Ñame egg"))?.id).toBe(food.id);
    expect(await q.searchFoodsByName("ña")).toHaveLength(1);
    expect(await q.searchFoodsByName("%")).toHaveLength(0);

    const today = new Date().toLocaleDateString("en-CA");
    for (const date of [today, "2020-01-01"]) {
      await q.addLogEntry(
        date,
        { food, quantity: 2, unit: null, servingLabel: "piece" } as never,
        "breakfast",
      );
    }
    expect((await q.getDayData(today)).macros.calories.current).toBe(140);

    // Editing a food updates today but leaves past days frozen.
    await q.updateCachedFoodNutrients(food.id, { ...egg, calories: 100 });
    expect((await q.getDayData(today)).macros.calories.current).toBe(200);
    expect((await q.getDayData("2020-01-01")).macros.calories.current).toBe(140);

    const preset = await q.createMealPresetFromDay("Eggs", today, "breakfast");
    expect(preset.totalCalories).toBe(200);
    await q.addPresetToLog(today, preset, "lunch");
    expect((await q.getDayData(today)).meals.lunch).toHaveLength(1);
    expect((await q.getRecentFoods())[0].useCount).toBe(3);

    // Deleting a food keeps history and removes it from presets.
    await q.deleteCachedFood(food.id);
    expect((await q.getDayData("2020-01-01")).macros.calories.current).toBe(140);
    expect((await q.getMealPresets())[0].items).toHaveLength(0);

    await q.deleteDayLog(today);
    const range = await q.getRangeDayData("2020-01-01", "2020-01-02");
    expect(range["2020-01-01"].macros.calories.current).toBe(140);
    expect(range["2020-01-02"].macros.calories.current).toBe(0);
  });

  it("updates goals", async () => {
    const goals = await q.updateGoals({ calories: 1800, gender: "female" });
    expect(goals).toMatchObject({ calories: 1800, gender: "female", age: 25 });
  });
});

describe("Supabase import", () => {
  const remote: Record<string, object[]> = {
    foods: [{ id: 7, name: "Rice", ...{ serving_size: 1, serving_unit: "cup" }, calories: 200, protein: 4, carbs: 44, fat: 0, source: "gemini", created_at: "2026-01-02T08:00:00.123456+08:00" }],
    daily_logs: [{ id: 3, log_date: "2026-01-02", created_at: "2026-01-02T00:00:00+00:00" }],
    log_entries: [{ id: 9, log_id: 3, food_id: 7, meal_type: "lunch", servings: 1, nutrients_snapshot: { calories: 200 }, created_at: "2026-01-02T00:00:00+00:00" }],
    meal_presets: [],
    meal_preset_items: [],
    user_goals: [{ id: 1, age: 30, gender: "male", calories: 2200 }],
  };
  const fetchImpl = async (input: string) => {
    const url = new URL(input);
    const rows = remote[url.pathname.split("/").pop()!];
    return new Response(JSON.stringify(rows.slice(Number(url.searchParams.get("offset")))));
  };
  const options = { url: "https://x.supabase.co", key: "test", fetchImpl, dbFile: path.join(tmp, "t.db") };

  it("copies every table and refuses to overwrite without --replace", async () => {
    expect(await importFromSupabase(options as never)).toMatchObject({ foods: 1, log_entries: 1, user_goals: 1 });
    await expect(importFromSupabase(options as never)).rejects.toThrow("already has data");
    await importFromSupabase({ ...options, replace: true } as never);

    const db = new DatabaseSync(options.dbFile);
    expect(db.prepare("SELECT created_at FROM foods").get()?.created_at).toBe("2026-01-02T00:00:00.123Z");
    expect(db.prepare("SELECT calories FROM user_goals").get()?.calories).toBe(2200);
    db.close();
    expect(fs.readdirSync(tmp).some((name) => name.includes("backup"))).toBe(true);
  });
});
