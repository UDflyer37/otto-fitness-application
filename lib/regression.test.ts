import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { plateBreakdown, barTotal, oneRepMax, STANDARD_PLATES } from "./plates";
import { programFocus, recommendation } from "./recommend";
import { supersetInfo, normalizeSupersetFlags, supersetLabel } from "./supersets";
import { parseWorkoutCsv } from "./workoutFile";
import type { Program } from "./types";

const library = [
  { id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" as const },
  { id: "bench-press", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" as const },
  { id: "barbell-row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
  { id: "lat-pulldown", name: "Lat Pulldown", sets: "3", reps: "10", percent: null, lift: null },
  { id: "triceps-pushdown", name: "Triceps Pushdown", sets: "3", reps: "12", percent: null, lift: null },
  { id: "smith-squat", name: "Smith Machine Squat", sets: "4", reps: "8", percent: null, lift: "squat" as const },
];

const program = (id: string, name: string, exercises: string[]): Program => ({
  id,
  name,
  tags: [],
  exercises: exercises.map((exercise, index) => ({
    id: `${id}-${index}`,
    name: exercise,
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
    superset: false,
  })),
});

describe("workout parsing regressions", () => {
  it("normalizes spoken numbers and keeps explicit prescriptions ahead of suggestions", () => {
    const draft = parseWorkoutDescription(
      "Push day: five by five bench at eighty percent, then 3 sets of 12 triceps pushdown",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises.slice(0, 2)).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Triceps Pushdown", sets: "3", reps: "12", percent: null },
    ]);
    expect(new Set(draft.exercises.map((exercise) => exercise.name)).size).toBe(draft.exercises.length);
  });

  it("turns body-part and equipment intent into specific editable movements", () => {
    const draft = parseWorkoutDescription("Destroy my legs on the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Smith Machine Squat", suggested: true, lift: "squat" }),
        expect.objectContaining({ name: "Back Squat", suggested: true }),
      ]),
    );
  });
});

describe("file import regressions", () => {
  it("parses quoted CSV rows, rounds percent fields, and derives focus tags", () => {
    const programs = parseWorkoutCsv(`workout,order,exercise,sets,reps,percent,lift,notes,superset
"Meet Prep",1,"Back Squat",5,5,82.4,squat,"pause, then drive",yes
"Meet Prep",2,"Bench Press",4,6,75,bench,,true`);

    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({
      name: "Meet Prep",
      tags: ["Squat", "Bench"],
      exercises: [
        {
          id: "meet-prep-1",
          name: "Back Squat",
          sets: "5",
          reps: "5",
          percent: 82,
          lift: "squat",
          notes: "pause, then drive",
          superset: true,
        },
        { id: "meet-prep-2", name: "Bench Press", percent: 75, lift: "bench", superset: true },
      ],
    });
  });

  it("rejects CSV files missing the required grouping and movement columns", () => {
    expect(() => parseWorkoutCsv("name,sets,reps\nBack Squat,5,5")).toThrow(
      /workout.*exercise/i,
    );
  });
});

describe("recommendation regressions", () => {
  it("classifies mixed lower-and-upper days as full body instead of leg days", () => {
    expect(programFocus(program("mixed", "Mixed", ["Back Squat", "Bench Press"]))).toBe("full");
    expect(programFocus(program("lower", "Lower", ["Back Squat", "Leg Press", "Bench Press"]))).toBe("legs");
  });

  it("avoids recently completed workouts when picking from the daily cycle", () => {
    const date = new Date("2026-12-23T12:00:00Z");
    const dayNumber = Math.round(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86_400_000);
    const focusIndex = ((dayNumber % 5) + 5) % 5;
    const cycleFocus = ["legs", "push", "pull", "upper", "full"][focusIndex];
    const movementsByFocus: Record<string, string[]> = {
      legs: ["Back Squat"],
      push: ["Bench Press"],
      pull: ["Barbell Row"],
      upper: ["Bench Press", "Barbell Row"],
      full: ["Back Squat", "Bench Press", "Barbell Row"],
    };
    const candidates = [
      program("recent", "Recent", movementsByFocus[cycleFocus]),
      program("fresh", "Fresh", movementsByFocus[cycleFocus]),
      program("other", "Other", ["Barbell Row"]),
    ];

    const result = recommendation(candidates, [{ id: "h1", programId: "recent", programName: "Recent", finishedAt: date.getTime(), durationMs: 1, completedCount: 1, totalCount: 1 }], date);

    expect(result.program?.id).toBe("fresh");
  });
});

describe("superset and plate regressions", () => {
  it("pairs legacy one-sided superset flags and labels groups after Z", () => {
    const legacyRows = [
      { id: "legacy-a", superset: true },
      { id: "legacy-b", superset: false },
    ];
    expect(normalizeSupersetFlags(legacyRows)).toEqual([
      { id: "legacy-a", superset: true },
      { id: "legacy-b", superset: true },
    ]);

    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `group-${index + 1}-a`, superset: true },
      { id: `group-${index + 1}-b`, superset: true },
      { id: `solo-${index + 1}`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);
    expect(supersetLabel(info, "group-27-a")).toBe("AA1");
    expect(supersetLabel(info, "group-27-b")).toBe("AA2");
  });

  it("reports achievable plate loads, total bar weight, and Epley maxes", () => {
    expect(plateBreakdown(333, 45, STANDARD_PLATES)).toEqual({
      loads: [
        { plate: 45, count: 3 },
        { plate: 5, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 142.5,
      achieved: 330,
      short: 3,
    });
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, STANDARD_PLATES)).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
  });
});
