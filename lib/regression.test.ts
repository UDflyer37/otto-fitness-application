import { describe, expect, it } from "vitest";
import { libraryFromPrograms } from "./library";
import { plateBreakdown, barTotal, oneRepMax } from "./plates";
import { DEFAULT_PROGRAMS, importAnvilTables } from "./programs";
import { parseWorkoutDescription } from "./parseWorkout";
import { programFocus, recommendation } from "./recommend";
import { exerciseTarget, isExerciseComplete, isExerciseDone, resolvedExercise } from "./state";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { parseWorkoutCsv } from "./workoutFile";
import type { Exercise, Program } from "./types";

const library = libraryFromPrograms(DEFAULT_PROGRAMS);

function exercise(name: string, overrides: Partial<Exercise> = {}): Exercise {
  return {
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    name,
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
    superset: false,
    ...overrides,
  };
}

function program(id: string, exercises: Exercise[]): Program {
  return { id, name: id, tags: [], exercises };
}

describe("workout text parsing", () => {
  it("normalizes spoken numbers, percentages, and title lines", () => {
    const parsed = parseWorkoutDescription(
      "workout: Heavy Push\nfive by five bench press at eighty percent then three sets of eight overhead press",
      library,
    );

    expect(parsed.name).toBe("Heavy Push");
    expect(parsed.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Overhead Press", sets: "3", reps: "8", lift: "press" },
    ]);
  });

  it("turns body-part and equipment intent into deterministic suggested movements", () => {
    const parsed = parseWorkoutDescription("destroy my legs with the smith machine", library);

    expect(parsed.name).toBe("Leg Day");
    expect(parsed.exercises.map((item) => item.name).slice(0, 3)).toEqual([
      "Smith Machine Squat",
      "Smith Machine Hip Thrust",
      "Smith Machine Calf Raise",
    ]);
    expect(parsed.exercises.every((item) => item.suggested)).toBe(true);
  });
});

describe("workout importers", () => {
  it("parses quoted CSV fields, rounded percentages, lifts, and supersets", () => {
    const programs = parseWorkoutCsv(
      [
        "Workout,Exercise,Sets,Reps,Percent,Lift,Notes,Superset",
        'Push Day,"Bench, paused",5,3,82.4%,bench,"keep tight, no bounce",yes',
        'Push Day,"Cable Fly",3,12,,,"slow eccentric",no',
      ].join("\n"),
    );

    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({ id: "push-day-1", name: "Push Day", tags: ["Bench"] });
    expect(programs[0].exercises).toMatchObject([
      {
        id: "push-day-1",
        name: "Bench, paused",
        sets: "5",
        reps: "3",
        percent: 82,
        lift: "bench",
        notes: "keep tight, no bounce",
        superset: true,
      },
      { id: "push-day-2", name: "Cable Fly", sets: "3", reps: "12", percent: null },
    ]);
  });

  it("keeps legacy Anvil exports ordered and fills safe exercise defaults", () => {
    const programs = importAnvilTables({
      workouts: [
        { workout: "Day B", index: 2, deadlift: true },
        { workout: "Day A", index: 1, bench: true, freeweights_only: true },
      ],
      workout_details: [
        { title: "Day A", order: 2, workout: "Barbell Row", reps: 8 },
        { title: "Day A", order: 1, workout: "Bench Press", sets: 5, reps: 5, bench: true },
        { title: "Day B", order: 1, workout: "Deadlift", sets: 1, reps: 5, deadlift: true },
      ],
    });

    expect(programs.map((item) => item.name)).toEqual(["Day A", "Day B"]);
    expect(programs[0].tags).toEqual(["Bench", "Free weights"]);
    expect(programs[0].exercises).toMatchObject([
      { id: "day-a-0", name: "Bench Press", sets: "5", reps: "5", lift: "bench" },
      { id: "day-a-1", name: "Barbell Row", sets: "3", reps: "8", lift: null },
    ]);
  });
});

describe("recommendations", () => {
  it("classifies mixed programs and avoids recently completed workouts", () => {
    const recent = program("recent", [
      exercise("Bench Press"),
      exercise("Overhead Press"),
      exercise("Triceps Pushdown"),
    ]);
    const alternate = program("alternate", [exercise("Incline Bench Press"), exercise("Dip")]);
    const fallback = program("fallback", [exercise("Back Squat"), exercise("Bench Press")]);
    const when = new Date("2026-01-03T12:00:00");

    expect(programFocus(fallback)).toBe("full");
    expect(programFocus(recent)).toBe("push");

    const pick = recommendation(
      [recent, alternate, fallback],
      [
        {
          id: "h1",
          programId: "recent",
          programName: "recent",
          finishedAt: when.getTime(),
          durationMs: 1,
          completedCount: 1,
          totalCount: 1,
        },
      ],
      when,
    );

    expect(pick.focus).toBe("push");
    expect(pick.program?.id).toBe("alternate");
  });
});

describe("supersets and session math", () => {
  it("normalizes legacy paired superset flags and labels groups past Z", () => {
    const rows = [
      { id: "legacy-first", superset: true },
      { id: "legacy-second", superset: false },
      ...Array.from({ length: 27 }, (_, index) => [
        { id: `group-${index}-a`, superset: true },
        { id: `group-${index}-b`, superset: true },
        { id: `separator-${index}`, superset: false },
      ]).flat(),
    ];

    const normalized = normalizeSupersetFlags(rows);
    const info = supersetInfo(normalized);

    expect(normalized.slice(0, 2).map((row) => row.superset)).toEqual([true, true]);
    expect(supersetLabel(info, "legacy-first")).toBe("A1");
    expect(supersetLabel(info, "group-26-b")).toBe("AA2");
  });

  it("calculates plate targets, working maxes, skipped sets, and mid-session swaps", () => {
    expect(plateBreakdown(230, 45, [45, 35, 25, 10, 5, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 92.5,
      achieved: 230,
      short: 0,
    });
    expect(barTotal({ 45: 1, 10: 1, 2.5: 1 }, 45, [45, 35, 25, 10, 5, 2.5])).toBe(160);
    expect(oneRepMax(225, 5)).toBe(263);

    const squat = exercise("Back Squat", { sets: "3-4", percent: 80, lift: "squat" });
    const settings = {
      maxes: { squat: 405, bench: null, deadlift: null, press: null },
      workingMax: true,
      barWeight: 45,
      plates: [45, 35, 25, 10, 5],
    };

    expect(exerciseTarget(settings, squat)).toBe(290);
    expect(isExerciseComplete(squat, { setsDone: 3, skipped: false, note: "" })).toBe(true);
    expect(isExerciseComplete(squat, { setsDone: 99, skipped: true, note: "" })).toBe(false);
    expect(isExerciseDone(squat, { setsDone: 0, skipped: true, note: "" })).toBe(true);
    expect(
      resolvedExercise(squat, {
        setsDone: 0,
        skipped: false,
        note: "",
        swap: { name: "Goblet Squat", sets: "4", reps: "12", percent: null, lift: null },
      }),
    ).toMatchObject({ name: "Goblet Squat", sets: "4", reps: "12", notes: squat.notes });
  });
});
