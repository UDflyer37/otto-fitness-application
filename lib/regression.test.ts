import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { plateBreakdown, barTotal, oneRepMax } from "./plates";
import { importAnvilTables } from "./programs";
import { CYCLE, localDayNumber, recommendation } from "./recommend";
import {
  exerciseTarget,
  isExerciseComplete,
  isExerciseDone,
  resolvedExercise,
} from "./state";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { AppSettings, Exercise, HistoryEntry, LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const library: LibraryExercise[] = [
  {
    id: "bench",
    name: "Bench Press",
    sets: "4",
    reps: "6",
    percent: 70,
    lift: "bench",
  },
  {
    id: "squat",
    name: "Back Squat",
    sets: "3",
    reps: "5",
    percent: 75,
    lift: "squat",
  },
  {
    id: "row",
    name: "Barbell Row",
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
  },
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

function dateForFocus(focus: (typeof CYCLE)[number]) {
  const date = new Date(2026, 0, 1, 12);
  while (CYCLE[localDayNumber(date) % CYCLE.length] !== focus) {
    date.setDate(date.getDate() + 1);
  }
  return date;
}

describe("workout description parsing", () => {
  it("turns spoken numbers and percentages into editable exercises", () => {
    const draft = parseWorkoutDescription(
      "Workout: Strength\nfive by five bench press at eighty percent; three sets of ten back squat",
      library,
    );

    expect(draft.name).toBe("Strength");
    expect(draft.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Back Squat", sets: "3", reps: "10", percent: 75, lift: "squat" },
    ]);
  });

  it("uses body-part and equipment intent only to fill missing movements", () => {
    const draft = parseWorkoutDescription("destroy my legs on the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises[0]).toMatchObject({
      name: "Smith Machine Squat",
      sets: "3",
      reps: "8",
      lift: "squat",
      suggested: true,
    });
    expect(draft.exercises.map((exercise) => exercise.name)).toContain("Smith Machine Hip Thrust");
  });
});

describe("workout file imports", () => {
  it("parses quoted CSV fields, percentages, lift tags, and supersets", () => {
    const programs = parseWorkoutCsv(
      [
        "workout,exercise,sets,reps,percent,lift,notes,superset",
        '"Hypertrophy, A","Bench Press",4,8,75,bench,"pause, then ""explode""",yes',
        '"Hypertrophy, A","Barbell Row",4,10,,,"keep strict",no',
      ].join("\n"),
    );

    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({
      name: "Hypertrophy, A",
      tags: ["Bench"],
    });
    expect(programs[0].exercises).toMatchObject([
      {
        name: "Bench Press",
        sets: "4",
        reps: "8",
        percent: 75,
        lift: "bench",
        notes: 'pause, then "explode"',
        superset: true,
      },
      { name: "Barbell Row", sets: "4", reps: "10", percent: null, lift: null },
    ]);
  });

  it("imports legacy Anvil tables in workout and movement order with defaults", () => {
    const programs = importAnvilTables({
      workouts: [
        { workout: "Bench Day", index: 2, bench: true },
        { workout: "Squat Day", index: 1, squat: true, freeweights_only: true },
      ],
      workout_details: [
        { title: "Squat Day", order: 2, workout: "Lunge", reps: 12, superset_2: true },
        { title: "Bench Day", order: 1, workout: "Bench Press", sets: 5, reps: 5, bench: true },
        { title: "Squat Day", order: 1, workout: "Back Squat", sets: 4, percent: 80, squat: true },
      ],
    });

    expect(programs.map((item) => item.name)).toEqual(["Squat Day", "Bench Day"]);
    expect(programs[0]).toMatchObject({
      tags: ["Squat", "Free weights"],
      exercises: [
        { name: "Back Squat", sets: "4", reps: "8", percent: 80, lift: "squat" },
        { name: "Lunge", sets: "3", reps: "12", percent: null, lift: null, superset: true },
      ],
    });
  });
});

describe("recommendations", () => {
  it("avoids repeating a recently completed workout for the active focus", () => {
    const date = dateForFocus("legs");
    const programs = [
      program("legs-a", "Legs A", ["Back Squat", "Romanian Deadlift"]),
      program("legs-b", "Legs B", ["Leg Press", "Leg Curl"]),
      program("push", "Push", ["Bench Press", "Overhead Press"]),
      program("pull", "Pull", ["Barbell Row", "Lat Pulldown"]),
      program("upper", "Upper", ["Bench Press", "Barbell Row"]),
      program("full", "Full", ["Back Squat", "Bench Press", "Barbell Row"]),
    ];
    const history: HistoryEntry[] = [
      {
        id: "recent",
        programId: "legs-a",
        programName: "Legs A",
        finishedAt: date.getTime() - 60 * 60 * 1000,
        durationMs: 1800000,
        completedCount: 2,
        skippedCount: 0,
        totalCount: 2,
      },
    ];

    expect(recommendation(programs, history, date)).toMatchObject({
      focus: "legs",
      program: { id: "legs-b" },
    });
  });
});

describe("supersets", () => {
  it("normalizes legacy single flags and labels groups past Z", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `a-${index + 1}`, superset: true },
      { id: `b-${index + 1}` },
    ]).flat();
    const info = supersetInfo(rows);

    expect(supersetLabel(info, "a-1")).toBe("A1");
    expect(supersetLabel(info, "b-1")).toBe("A2");
    expect(supersetLabel(info, "a-27")).toBe("AA1");
    expect(normalizeSupersetFlags([{ id: "solo", superset: true }])).toEqual([
      { id: "solo", superset: false },
    ]);
  });
});

describe("plate and session math", () => {
  it("reports achievable plate loads, bar totals, and estimated maxes", () => {
    expect(plateBreakdown(257, 45, [45, 25, 10, 5, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 10, count: 1 },
        { plate: 5, count: 1 },
      ],
      loadedPerSide: 105,
      achieved: 255,
      short: 2,
    });
    expect(barTotal({ 45: 2, 10: 1 }, 45, [45, 25, 10])).toBe(245);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("uses working maxes for targets and keeps skipped work out of completion", () => {
    const settings: AppSettings = {
      maxes: { squat: null, bench: 315, deadlift: null, press: null },
      workingMax: true,
      barWeight: 45,
      plates: [45, 25, 10, 5],
    };
    const exercise: Exercise = {
      id: "bench",
      name: "Bench Press",
      sets: "3",
      reps: "5",
      percent: 80,
      lift: "bench",
      superset: false,
      notes: "original note",
    };

    expect(exerciseTarget(settings, exercise)).toBe(225);
    expect(isExerciseComplete(exercise, { setsDone: 3, skipped: false, note: "" })).toBe(true);
    expect(isExerciseComplete(exercise, { setsDone: 99, skipped: true, note: "" })).toBe(false);
    expect(isExerciseDone(exercise, { setsDone: 0, skipped: true, note: "" })).toBe(true);
    expect(
      resolvedExercise(exercise, {
        setsDone: 0,
        skipped: false,
        note: "",
        swap: { name: "DB Bench", sets: "4", reps: "10", percent: null, lift: null },
      }),
    ).toMatchObject({
      name: "DB Bench",
      sets: "4",
      reps: "10",
      percent: null,
      lift: null,
      notes: "original note",
    });
  });
});
