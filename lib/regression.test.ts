import { describe, expect, it } from "vitest";

import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, plateBreakdown, oneRepMax } from "./plates";
import { importAnvilTables } from "./programs";
import { programFocus, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { parseWorkoutCsv } from "./workoutFile";
import type { HistoryEntry, LibraryExercise, Program } from "./types";

const library: LibraryExercise[] = [
  {
    id: "back-squat",
    name: "Back Squat",
    sets: "5",
    reps: "5",
    percent: 75,
    lift: "squat",
  },
  {
    id: "smith-machine-squat",
    name: "Smith Machine Squat",
    sets: "4",
    reps: "8",
    percent: null,
    lift: "squat",
  },
  {
    id: "barbell-row",
    name: "Barbell Row",
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
  },
  {
    id: "hammer-curl",
    name: "Hammer Curl",
    sets: "3",
    reps: "12",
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

describe("workout description parser", () => {
  it("understands dictated numbers, percentages, and multiple movement segments", () => {
    const draft = parseWorkoutDescription(
      "Leg day: five by five back squat at eighty percent, then three sets of eight barbell row and 2x12 hammer curl",
      library,
    );

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toMatchObject([
      { name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
      { name: "Barbell Row", sets: "3", reps: "8", percent: null },
      { name: "Hammer Curl", sets: "2", reps: "12", percent: null },
    ]);
  });

  it("fills an intent-only request with body-part and equipment-specific suggestions", () => {
    const draft = parseWorkoutDescription("destroy my legs, let's hit the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises[0]).toMatchObject({
      name: "Smith Machine Squat",
      suggested: true,
      lift: "squat",
    });
    expect(draft.exercises).toHaveLength(6);
    expect(new Set(draft.exercises.map((exercise) => exercise.name)).size).toBe(
      draft.exercises.length,
    );
  });
});

describe("workout file imports", () => {
  it("parses quoted CSV fields, rounded percentages, notes, and supersets", () => {
    const programs = parseWorkoutCsv(`workout,order,exercise,sets,reps,percent,lift,notes,superset
"Heavy, Day",2,"Back Squat",5,5,82.5%,squat,"pause at bottom",true
"Heavy, Day",1,"Barbell Row",3,8,,,"keep ""strict""
`);

    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({ name: "Heavy, Day", tags: ["Squat"] });
    expect(programs[0].exercises).toMatchObject([
      {
        id: "heavy-day-1",
        name: "Back Squat",
        sets: "5",
        reps: "5",
        percent: 83,
        lift: "squat",
        notes: "pause at bottom",
        superset: true,
      },
      {
        id: "heavy-day-2",
        name: "Barbell Row",
        sets: "3",
        reps: "8",
        percent: null,
        lift: null,
        notes: 'keep "strict"',
        superset: false,
      },
    ]);
  });

  it("rejects spreadsheets that omit the required workout or exercise columns", () => {
    expect(() => parseWorkoutCsv("session,sets,reps\nPush,3,10")).toThrow(
      /workout.*exercise/i,
    );
  });

  it("maps legacy Anvil exports in workout order with defaults and tags", () => {
    const programs = importAnvilTables({
      workouts: [
        { workout: "Bench Day", index: 2, bench: true },
        { workout: "Squat Day", index: 1, squat: true, freeweights_only: true },
      ],
      workout_details: [
        { title: "Squat Day", order: 2, workout: "Romanian Deadlift", deadlift: true },
        { title: "Squat Day", order: 1, workout: "Back Squat", sets: 5, reps: 5, percent: 80, squat: true },
        { title: "Bench Day", order: 1, workout: "Bench Press", bench: true, superset_2: true },
      ],
    });

    expect(programs.map((entry) => entry.name)).toEqual(["Squat Day", "Bench Day"]);
    expect(programs[0].tags).toEqual(["Squat", "Free weights"]);
    expect(programs[0].exercises).toMatchObject([
      { name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
      { name: "Romanian Deadlift", sets: "3", reps: "8", percent: null, lift: "deadlift" },
    ]);
    expect(programs[1].exercises[0]).toMatchObject({
      name: "Bench Press",
      lift: "bench",
      superset: true,
    });
  });
});

describe("superset grouping", () => {
  it("normalizes legacy pairs while dropping orphan flags", () => {
    const rows = [
      { id: "a", superset: true },
      { id: "b", superset: false },
      { id: "c", superset: false },
      { id: "d", superset: true },
    ];

    expect(normalizeSupersetFlags(rows)).toEqual([
      { id: "a", superset: true },
      { id: "b", superset: true },
      { id: "c", superset: false },
      { id: "d", superset: false },
    ]);
    expect(normalizeSupersetFlags(rows, { pairUp: false })).toEqual([
      { id: "a", superset: false },
      { id: "b", superset: false },
      { id: "c", superset: false },
      { id: "d", superset: false },
    ]);
  });

  it("labels groups beyond Z without colliding", () => {
    const rows = Array.from({ length: 27 }, (_value, index) => [
      { id: `a-${index}`, superset: true },
      { id: `b-${index}`, superset: true },
      { id: `solo-${index}`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "a-26")).toBe("AA1");
    expect(supersetLabel(info, "b-26")).toBe("AA2");
    expect(supersetLabel(info, "solo-26")).toBeNull();
  });
});

describe("recommendations", () => {
  it("classifies mixed lower and upper sessions as full body instead of leg-only", () => {
    expect(programFocus(program("full", "Full", ["Back Squat", "Bench Press"]))).toBe("full");
    expect(programFocus(program("legs", "Legs", ["Back Squat", "Romanian Deadlift", "Bench Press"]))).toBe(
      "legs",
    );
  });

  it("avoids repeating a recently completed workout for the same cycle day", () => {
    const date = new Date(2026, 0, 5, 12);
    const programs = [
      program("squat-a", "Squat A", ["Back Squat"]),
      program("squat-b", "Squat B", ["Romanian Deadlift"]),
      program("push", "Push", ["Bench Press"]),
      program("pull", "Pull", ["Barbell Row"]),
      program("full", "Full", ["Back Squat", "Bench Press", "Barbell Row"]),
    ];
    const first = recommendation(programs, [], date);
    const history: HistoryEntry[] = [
      {
        id: "recent",
        programId: first.program?.id ?? "",
        programName: first.program?.name ?? "",
        finishedAt: date.getTime() - 60 * 60 * 1000,
        durationMs: 45 * 60 * 1000,
        completedCount: 1,
        totalCount: 1,
      },
    ];

    const next = recommendation(programs, history, date);

    expect(next.focus).toBe(first.focus);
    expect(next.program?.id).not.toBe(first.program?.id);
  });
});

describe("plate math", () => {
  it("reports achievable loads and shortfall when the rack cannot exactly hit the target", () => {
    expect(plateBreakdown(202, 45, [45, 25, 10, 5, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 1 },
        { plate: 25, count: 1 },
        { plate: 5, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 77.5,
      achieved: 200,
      short: 2,
    });
  });

  it("totals per-side plate counts and estimates one-rep maxes", () => {
    expect(barTotal({ 45: 2, 25: 1, 10: 0, 5: 1, 2.5: 0 }, 45, [45, 25, 10, 5, 2.5])).toBe(285);
    expect(oneRepMax(225, 5)).toBe(263);
    expect(oneRepMax(225, 1)).toBe(225);
  });
});
