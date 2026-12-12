"use client";

import { useEffect } from "react";

import { MealBuilder } from "@/components/meal-builder/MealBuilder";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { useDashboardStore } from "@/store/useDashboardStore";

export default function MealBuilderPage() {
  const { loadPresets, presets, presetsLoading, error } =
    useDashboardStore();

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  return (
    <PageContainer>
      <PageHeader
        title="Meal Builder"
        description="Group multiple foods into one reusable meal by searching."
      />

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <MealBuilder presets={presets} loading={presetsLoading} />
    </PageContainer>
  );
}
