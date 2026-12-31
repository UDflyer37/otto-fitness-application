import { describe, expect, it } from "vitest";
import { parseCount } from "./library";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { importAnvilTables } from "./programs";
import {
  CYCLE,
  localDayNumber,
  programFocus,
  recommendation,
  type Focus,
} from "./recommend";
import {
  exerciseTarget,
  isExerciseComplete,
  isExerciseDone,
  resolvedExercise,
} from "./state";
import {
  normalizeSupersetFlags,
  supersetInfo,
  supersetLabel,
} from "./supersets";
import type {
  AppSettings,
  Exercise,
  ExerciseProgress,
  HistoryEntry,
  LibraryExercise,
  Program,
} from "./types";
import { parseWorkoutDescription } from "./parseWorkout";
import { parseWorkoutCsv } from "./workoutFile";

const library = (name: string, overrides: Partial<LibraryExercise> = {}): LibraryExercise => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  name,
  sets: "3",
  reps: "8",
  percent: null,
  lift: null,
  ...overrides,
});

const exercise = (name: string, overrides: Partial<Exercise> = {}): Exercise => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  name,
  sets: "3",
  reps: "8",
  percent: null,
  lift: null,
  superset: false,
  ...overrides,
});

const program = (id: string, names: string[]): Program => ({
  id,
  name: id,
  tags: [],
  exercises: names.map((name, index) => exercise(name, { id: `${id}-${index}` })),
});

describe("workout description parsing", () => {
  it("normalizes spoken numbers, named lifts, and themed equipment suggestions", () => {
    const draft = parseWorkoutDescription(
      "push day: five by five bench at eighty percent then three sets of ten barbell row; destroy my legs with the smith machine",
      [
        library("Bench Press", { sets: "4", reps: "6", lift: "bench" }),
        library("Barbell Row"),
        library("Smith Machine Squat", { lift: "squat" }),
        library("Smith Machine Calf Raise"),
      ],
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Bench Press", sets: "5", reps: "5", percent: 80 }),
        expect.objectContaining({ name: "Barbell Row", sets: "3", reps: "10" }),
        expect.objectContaining({ name: "Smith Machine Squat", suggested: true }),
      ]),
    );
  });

  it("uses safe defaults for counts while bounding parsed set values", () => {
    expect(parseCount("AMRAP", 4)).toBe(4);
    expect(parseCount("3-4")).toBe(3);
    expect(parseCount("200")).toBe(50);
    expect(parseCount("0")).toBe(1);
  });
});

describe("workout file importers", () => {
  it("parses quoted CSV fields, rounded percentages, lift tags, and superset flags", () => {
    const csv = [
      "workout,exercise,sets,reps,percent,lift,notes,superset",
      '"Meet Prep","Bench Press",5,3,"82.4%","bench","pause, two count",yes',
      '"Meet Prep","Barbell Row",4,8,,,"keep torso still",no',
      '"Pump","Cable Fly",3,12,,,"line one',
      'line two",',
    ].join("\n");

    const programs = parseWorkoutCsv(csv);

    expect(programs).toHaveLength(2);
    expect(programs[0]).toMatchObject({
      name: "Meet Prep",
      tags: ["Bench"],
      exercises: [
        expect.objectContaining({
          name: "Bench Press",
          percent: 82,
          lift: "bench",
          superset: true,
          notes: "pause, two count",
        }),
        expect.objectContaining({ name: "Barbell Row", sets: "4", reps: "8" }),
      ],
    });
    expect(programs[1].exercises[0].notes).toBe("line one\nline two");
  });

  it("rejects CSV files without the required grouping and movement columns", () => {
    expect(() => parseWorkoutCsv("day,sets,reps\nA,3,5")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });

  it("imports legacy Anvil tables in workout/order order with defaults and tags", () => {
    const programs = importAnvilTables({
      workouts: [
        { workout: "Day B", index: 2, bench: true },
        { workout: "Day A", index: 1, freeweights_only: true },
      ],
      workout_details: [
        { title: "Day A", order: 2, workout: "Barbell Row", superset_2: true },
        { title: "Day A", order: 1, workout: "Back Squat", sets: null, reps: null, squat: true },
        { title: "Day B", order: 1, workout: "Bench Press", sets: 5, reps: 5, bench: true },
      ],
    });

    expect(programs.map((item) => item.name)).toEqual(["Day A", "Day B"]);
    expect(programs[0]).toMatchObject({
      tags: ["Free weights"],
      exercises: [
        expect.objectContaining({ name: "Back Squat", sets: "3", reps: "8", lift: "squat" }),
        expect.objectContaining({ name: "Barbell Row", superset: true }),
      ],
    });
    expect(programs[1].tags).toEqual(["Bench"]);
  });
});

describe("recommendations", () => {
  const focusNames: Record<Focus, string[]> = {
    legs: ["Back Squat"],
    push: ["Bench Press"],
    pull: ["Barbell Row"],
    upper: ["Bench Press", "Barbell Row"],
    full: ["Back Squat", "Bench Press", "Barbell Row"],
  };

  it("classifies mixed movement patterns without mistaking leg press for push work", () => {
    expect(programFocus(program("legs", ["Leg Press", "Romanian Deadlift"]))).toBe("legs");
    expect(programFocus(program("upper", ["Bench Press", "Barbell Row"]))).toBe("upper");
    expect(programFocus(program("full", ["Back Squat", "Bench Press", "Barbell Row"]))).toBe("full");
  });

  it("avoids recently completed workouts but allows stale history to rotate normally", () => {
    const date = new Date(2026, 0, 7, 12);
    const todaysFocus = CYCLE[((localDayNumber(date) % CYCLE.length) + CYCLE.length) % CYCLE.length];
    const programs = CYCLE.flatMap((focus) => [
      program(`${focus}-a`, focusNames[focus]),
      program(`${focus}-b`, focusNames[focus]),
    ]);
    const baseline = recommendation(programs, [], date).program;
    expect(baseline).not.toBeNull();

    const recent: HistoryEntry = {
      id: "recent",
      programId: baseline!.id,
      programName: baseline!.name,
      finishedAt: date.getTime() - 60 * 60_000,
      durationMs: 30 * 60_000,
      completedCount: 3,
      totalCount: 3,
    };
    const stale = { ...recent, id: "stale", finishedAt: date.getTime() - 40 * 60 * 60_000 };

    expect(programFocus(baseline!)).toBe(todaysFocus);
    expect(recommendation(programs, [recent], date).program?.id).not.toBe(baseline!.id);
    expect(recommendation(programs, [stale], date).program?.id).toBe(baseline!.id);
  });
});

describe("superset metadata", () => {
  it("labels more than 26 real groups and clears orphaned flags", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `a-${index}`, superset: true },
      { id: `b-${index}`, superset: true },
      { id: `rest-${index}` },
    ]).flat();

    const info = supersetInfo(rows, { pairUp: false });
    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "a-26")).toBe("AA1");
    expect(supersetLabel(info, "b-26")).toBe("AA2");

    expect(normalizeSupersetFlags([{ id: "orphan", superset: true }], { pairUp: false })).toEqual([
      { id: "orphan", superset: false },
    ]);
  });
});

describe("plate math and session completion", () => {
  it("reports achievable plate loads and derived strength totals", () => {
    expect(plateBreakdown(333, 45, [45, 25, 10, 5, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 3 },
        { plate: 5, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 142.5,
      achieved: 330,
      short: 3,
    });
    expect(barTotal({ 45: 2, 25: 1, 5: 1 }, 45, [45, 35, 25, 10, 5])).toBe(285);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("uses working maxes for target weights and treats skipped work as done but incomplete", () => {
    const settings: AppSettings = {
      maxes: { squat: 405, bench: null, deadlift: null, press: null },
      workingMax: true,
      barWeight: 45,
      plates: [45, 35, 25, 10, 5],
    };
    const squat = exercise("Back Squat", { sets: "3-5", percent: 80, lift: "squat" });
    const skipped: ExerciseProgress = { setsDone: 99, skipped: true, note: "" };

    expect(exerciseTarget(settings, squat)).toBe(290);
    expect(isExerciseComplete(squat, skipped)).toBe(false);
    expect(isExerciseDone(squat, skipped)).toBe(true);
    expect(
      resolvedExercise(squat, {
        setsDone: 0,
        skipped: false,
        note: "",
        swap: { name: "Front Squat", sets: "4", reps: "6", percent: 70, lift: "squat" },
      }),
    ).toMatchObject({ name: "Front Squat", sets: "4", reps: "6", percent: 70, lift: "squat" });
  });
});
