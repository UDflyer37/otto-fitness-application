import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { parseWorkoutCsv } from "./workoutFile";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { recommendation } from "./recommend";
import { supersetInfo, normalizeSupersetFlags } from "./supersets";
import {
  DEFAULT_SETTINGS,
  exerciseTarget,
  isExerciseComplete,
  isExerciseDone,
  resolvedExercise,
  workingMaxFor,
} from "./state";
import type { Exercise, LibraryExercise, Program } from "./types";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
  { id: "smith-squat", name: "Smith Machine Squat", sets: "4", reps: "10", percent: null, lift: "squat" },
  { id: "smith-hip", name: "Smith Machine Hip Thrust", sets: "3", reps: "12", percent: null, lift: null },
  { id: "curl", name: "Hammer Curl", sets: "3", reps: "10", percent: null, lift: null },
];

function exercise(name: string, options: Partial<Exercise> = {}): Exercise {
  return {
    id: name.toLowerCase().replace(/\W+/g, "-"),
    name,
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
    superset: false,
    ...options,
  };
}

function program(id: string, name: string, exercises: Exercise[]): Program {
  return { id, name, tags: [], exercises };
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers and maps shorthand movement names to the library", () => {
    const draft = parseWorkoutDescription(
      "Tuesday strength: five by five bench at eighty percent, then three sets of ten rows",
      library,
    );

    expect(draft.name).toBe("Tuesday strength");
    expect(draft.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Barbell Row", sets: "3", reps: "10" },
    ]);
  });

  it("builds an equipment-specific session when intent is given without explicit movements", () => {
    const draft = parseWorkoutDescription("destroy my legs, let's hit the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises.length).toBeGreaterThanOrEqual(2);
    expect(draft.exercises[0]).toMatchObject({
      name: "Smith Machine Squat",
      sets: "4",
      reps: "10",
      lift: "squat",
      suggested: true,
    });
    expect(draft.exercises.map((item) => item.name)).toContain("Smith Machine Hip Thrust");
  });
});

describe("CSV workout imports", () => {
  it("honors quoted fields, groups rows into programs, rounds percentages, and tags lifts", () => {
    const programs = parseWorkoutCsv(`Workout,Exercise,Sets,Reps,Percent,Lift,Notes,Superset
Push,"Bench Press",5,5,82.4,bench,"pause, then drive",yes
Push,"DB Row",3,10,,,"keep ""flat"" back",no
Legs,"Back Squat",4,6,75%,squat,,`);

    expect(programs).toHaveLength(2);
    expect(programs[0]).toMatchObject({
      id: "push-1",
      name: "Push",
      tags: ["Bench"],
      exercises: [
        {
          id: "push-1",
          name: "Bench Press",
          sets: "5",
          reps: "5",
          percent: 82,
          lift: "bench",
          notes: "pause, then drive",
          superset: true,
        },
        {
          id: "push-2",
          name: "DB Row",
          notes: 'keep "flat" back',
        },
      ],
    });
    expect(programs[1].tags).toEqual(["Squat"]);
    expect(programs[1].exercises[0].percent).toBe(75);
  });

  it("rejects files missing the required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("Name,Sets\nBench,5")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });
});

describe("recommendations", () => {
  it("avoids recently completed workouts when there is another matching option", () => {
    const programs = [
      program("push-a", "Push A", [exercise("Bench Press"), exercise("Overhead Press")]),
      program("push-b", "Push B", [exercise("Incline Bench Press"), exercise("Dip")]),
      program("pull-a", "Pull A", [exercise("Barbell Row"), exercise("Pull-Up")]),
      program("legs-a", "Legs A", [exercise("Back Squat"), exercise("Romanian Deadlift")]),
      program("full-a", "Full A", [exercise("Back Squat"), exercise("Bench Press"), exercise("Barbell Row")]),
    ];
    const date = new Date(2026, 0, 3, 12);
    const firstPick = recommendation(programs, [], date).program;

    expect(firstPick).not.toBeNull();

    const nextPick = recommendation(
      programs,
      [
        {
          id: "history-1",
          programId: firstPick!.id,
          programName: firstPick!.name,
          finishedAt: date.getTime() - 60 * 60 * 1000,
          durationMs: 45 * 60 * 1000,
          completedCount: 3,
          totalCount: 3,
        },
      ],
      date,
    ).program;

    expect(nextPick?.id).not.toBe(firstPick!.id);
  });
});

describe("supersets", () => {
  it("pairs legacy single flags and removes orphaned flags when pair-up is disabled", () => {
    const rows = [{ id: "a", superset: true }, { id: "b" }, { id: "c", superset: true }];

    expect(supersetInfo(rows).groups).toEqual([{ index: 1, letter: "A", ids: ["a", "b"] }]);
    expect(normalizeSupersetFlags(rows, { pairUp: false })).toEqual([
      { id: "a", superset: false },
      { id: "b", superset: false },
      { id: "c", superset: false },
    ]);
  });

  it("labels groups beyond Z with spreadsheet-style letters", () => {
    const rows = Array.from({ length: 54 }, (_, index) => ({
      id: `row-${index + 1}`,
      superset: index % 2 === 0,
    }));

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(info.groups[26]).toEqual({ index: 27, letter: "AA", ids: ["row-53", "row-54"] });
  });
});

describe("plate and session state math", () => {
  it("reports achievable bar loads and one-rep max estimates", () => {
    const result = plateBreakdown(318, 45, [45, 25, 10, 5, 2.5]);

    expect(result).toEqual({
      loads: [
        { plate: 45, count: 3 },
      ],
      loadedPerSide: 135,
      achieved: 315,
      short: 3,
    });
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, [45, 35, 25, 10, 5, 2.5])).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("uses the working max setting and rounds exercise targets to plate-friendly weights", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      maxes: { ...DEFAULT_SETTINGS.maxes, squat: 405 },
      workingMax: true,
    };

    expect(workingMaxFor(settings, "squat")).toBe(365);
    expect(exerciseTarget(settings, exercise("Back Squat", { lift: "squat", percent: 80 }))).toBe(290);
    expect(exerciseTarget({ ...settings, workingMax: false }, exercise("Back Squat", { lift: "squat", percent: 80 }))).toBe(325);
  });

  it("keeps skipped movements out of completion counts and resolves mid-session swaps", () => {
    const original = exercise("Back Squat", {
      sets: "3-4",
      reps: "5",
      percent: 75,
      lift: "squat",
      notes: "belt up",
    });
    const skipped = { setsDone: 5, skipped: true, note: "" };
    const swapped = resolvedExercise(original, {
      setsDone: 0,
      skipped: false,
      note: "",
      swap: { name: "Leg Press", sets: "4", reps: "12", percent: null, lift: null, demo: "leg-press" },
    });

    expect(isExerciseComplete(original, { setsDone: 3, skipped: false, note: "" })).toBe(true);
    expect(isExerciseComplete(original, skipped)).toBe(false);
    expect(isExerciseDone(original, skipped)).toBe(true);
    expect(swapped).toMatchObject({
      name: "Leg Press",
      sets: "4",
      reps: "12",
      percent: null,
      lift: null,
      notes: "belt up",
      demo: "leg-press",
    });
  });
});
