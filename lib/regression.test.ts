import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { importAnvilTables } from "./programs";
import { CYCLE, localDayNumber, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { parseWorkoutCsv } from "./workoutFile";
import type { LibraryExercise, Program } from "./types";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
  { id: "squat", name: "Back Squat", sets: "3", reps: "5", percent: 80, lift: "squat" },
];

function program(id: string, name: string, exercise: string): Program {
  return {
    id,
    name,
    tags: [],
    exercises: [
      {
        id: `${id}-exercise`,
        name: exercise,
        sets: "3",
        reps: "8",
        percent: null,
        lift: null,
        superset: false,
      },
    ],
  };
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers and keeps explicit movements from dragging in a template", () => {
    const parsed = parseWorkoutDescription(
      "Push day: five by five bench at eighty percent, three sets of ten barbell row",
      library,
    );

    expect(parsed.name).toBe("Push Day");
    expect(parsed.exercises).toHaveLength(2);
    expect(parsed.exercises.map((exercise) => exercise.name)).toEqual(["Bench Press", "Barbell Row"]);
    expect(parsed.exercises[0]).toMatchObject({
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
    });
    expect(parsed.exercises[1]).toMatchObject({ sets: "3", reps: "10" });
    expect(parsed.exercises.some((exercise) => exercise.suggested)).toBe(false);
  });

  it("turns intent plus equipment into a deterministic suggested session", () => {
    const parsed = parseWorkoutDescription("destroy my legs, let's hit the smith machine", []);

    expect(parsed.name).toBe("Leg Day");
    expect(parsed.exercises).toHaveLength(6);
    expect(parsed.exercises.slice(0, 3).map((exercise) => exercise.name)).toEqual([
      "Smith Machine Squat",
      "Smith Machine Hip Thrust",
      "Smith Machine Calf Raise",
    ]);
    expect(parsed.exercises.every((exercise) => exercise.suggested)).toBe(true);
  });
});

describe("workout file import", () => {
  it("parses quoted CSV fields, rounded percentages, tags, and legacy superset flags", () => {
    const csv = [
      "workout,order,exercise,sets,reps,percent,lift,notes,superset",
      '"Heavy Day",1,"Bench Press",5,5,82.6,bench,"pause, tight",yes',
      '"Heavy Day",2,"Barbell Row",4,8,,,"pull hard",no',
    ].join("\n");

    const [parsed] = parseWorkoutCsv(csv);

    expect(parsed.name).toBe("Heavy Day");
    expect(parsed.tags).toEqual(["Bench"]);
    expect(parsed.exercises).toHaveLength(2);
    expect(parsed.exercises[0]).toMatchObject({
      id: "heavy-day-1",
      name: "Bench Press",
      percent: 83,
      lift: "bench",
      notes: "pause, tight",
      superset: true,
    });
    expect(parsed.exercises[1]).toMatchObject({
      id: "heavy-day-2",
      name: "Barbell Row",
      sets: "4",
      reps: "8",
      percent: null,
      lift: null,
      superset: false,
    });
  });

  it("rejects CSV without the required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("name,sets\nBench Press,5")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });

  it("imports Anvil table exports in workout and movement order with defaults", () => {
    const parsed = importAnvilTables({
      workouts: [
        { workout: "Second", index: 2, deadlift: true },
        { workout: "First", index: 1, bench: true, freeweights_only: true },
      ],
      workout_details: [
        { title: "First", order: 2, workout: "Barbell Row", reps: 10 },
        { title: "First", order: 1, workout: "Bench Press", sets: 5, bench: true },
        { title: "Second", order: 1, workout: "Deadlift", deadlift: true, percent: 85 },
      ],
    });

    expect(parsed.map((item) => item.name)).toEqual(["First", "Second"]);
    expect(parsed[0].tags).toEqual(["Bench", "Free weights"]);
    expect(parsed[0].exercises.map((exercise) => exercise.name)).toEqual(["Bench Press", "Barbell Row"]);
    expect(parsed[0].exercises[0]).toMatchObject({ sets: "5", reps: "8", lift: "bench" });
    expect(parsed[0].exercises[1]).toMatchObject({ sets: "3", reps: "10" });
    expect(parsed[1].exercises[0]).toMatchObject({ percent: 85, lift: "deadlift" });
  });
});

describe("superset handling", () => {
  it("pairs legacy one-sided flags and labels groups past Z", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `a${index + 1}`, superset: true },
      { id: `b${index + 1}`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "a1")).toBe("A1");
    expect(supersetLabel(info, "b1")).toBe("A2");
    expect(supersetLabel(info, "a27")).toBe("AA1");
    expect(supersetLabel(info, "b27")).toBe("AA2");
  });

  it("clears orphan flags when legacy pair-up is disabled", () => {
    const normalized = normalizeSupersetFlags(
      [
        { id: "one", superset: true },
        { id: "two", superset: false },
      ],
      { pairUp: false },
    );

    expect(normalized).toEqual([
      { id: "one", superset: false },
      { id: "two", superset: false },
    ]);
  });
});

describe("recommendations and plate math", () => {
  it("avoids recently finished workouts while keeping the daily focus cycle", () => {
    const programs = [
      program("push-a", "Push A", "Bench Press"),
      program("push-b", "Push B", "Overhead Press"),
      program("legs", "Legs", "Back Squat"),
    ];
    const date = Array.from({ length: 7 }, (_, offset) => new Date(2024, 0, 1 + offset, 12)).find(
      (candidate) => CYCLE[localDayNumber(candidate) % CYCLE.length] === "push",
    );

    expect(date).toBeDefined();

    const pick = recommendation(
      programs,
      [{ id: "history-1", programId: "push-a", programName: "Push A", finishedAt: date!.getTime(), durationMs: 1, completedCount: 1, totalCount: 1 }],
      date,
    );

    expect(pick.focus).toBe("push");
    expect(pick.program?.id).toBe("push-b");
  });

  it("reports achievable rack weight, shortfall, bar totals, and Epley maxes", () => {
    expect(plateBreakdown(103, 45, [25, 10, 5])).toEqual({
      loads: [{ plate: 25, count: 1 }],
      loadedPerSide: 25,
      achieved: 95,
      short: 8,
    });
    expect(barTotal({ 45: 1, 10: 2, 2.5: 1 }, 45, [45, 35, 25, 10, 5, 2.5])).toBe(180);
    expect(oneRepMax(225, 5)).toBe(263);
    expect(oneRepMax(225, 1)).toBe(225);
  });
});
