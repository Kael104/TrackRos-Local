export type MealType = "breakfast" | "lunch" | "dinner" | "snacks";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type FoodRow = {
  id: number;
  name: string;
  serving_size: number;
  serving_unit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number | null;
  sugar: number | null;
  sodium: number | null;
  saturated_fat: number | null;
  trans_fat: number | null;
  cholesterol: number | null;
  potassium: number | null;
  calcium: number | null;
  iron: number | null;
  source: string;
  created_at: string;
};

export type LogEntryRow = {
  id: number;
  log_id: number;
  food_id: number | null;
  meal_type: MealType;
  servings: number;
  serving_label: string | null;
  display_name: string | null;
  /** JSON text. */
  nutrients_snapshot: string | null;
  created_at: string;
};

export type UserGoalsRow = {
  id: number;
  age: number;
  gender: "male" | "female";
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  sugar_g: number;
  sodium_mg: number;
  saturated_fat_g: number;
  cholesterol_mg: number;
  potassium_mg: number;
  calcium_mg: number;
  iron_mg: number;
  updated_at: string;
};
