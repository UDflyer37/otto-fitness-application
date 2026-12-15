import { describe, expect, it } from "vitest";

import { parseWorkoutDescription, type DraftProgram } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { importAnvilTables } from "./programs";
import { CYCLE, localDayNumber, programFocus, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { LibraryExercise, Program } from "./types";
import { looksLikeCsv, parseWorkoutCsv } from "./workoutFile";

const library: LibraryExercise[] = [
  { id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: 75, lift: "squat" },
  { id: "bench-press", name: "Bench Press", sets: "3", reps: "5", percent: 80, lift: "bench" },
  { id: "overhead-press", name: "Overhead Press", sets: "3", reps: "8", percent: 70, lift: "press" },
  { id: "barbell-row", name: "Barbell Row", sets: "3", reps: "8", percent: null, lift: null },
  { id: "lat-pulldown", name: "Lat Pulldown", sets: "3", reps: "10", percent: null, lift: null },
  { id: "smith-squat", name: "Smith Machine Squat", sets: "4", reps: "8", percent: null, lift: "squat" },
  { id: "smith-hip-thrust", name: "Smith Machine Hip Thrust", sets: "3", reps: "10", percent: null, lift: null },
];

function names(program: DraftProgram) {
  return program.exercises.map((exercise) => exercise.name);
}

function program(id: string, exerciseNames: string[]): Program {
  return {
    id,
    name: id,
    tags: [],
    exercises: exerciseNames.map((name, index) => ({
      id: `${id}-${index}`,
      name,
      sets: "3",
      reps: "8",
      percent: null,
      lift: null,
      superset: false,
    })),
  };
}

function dateForFocus(focus: (typeof CYCLE)[number]) {
  const date = new Date(2024, 0, 1, 12);
  while (CYCLE[((localDayNumber(date) % CYCLE.length) + CYCLE.length) % CYCLE.length] !== focus) {
    date.setDate(date.getDate() + 1);
  }
  return date;
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers, percentages, and library movement names", () => {
    const draft = parseWorkoutDescription(
      "Push day: five by five bench at eighty percent, three sets of ten overhead press",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Overhead Press", sets: "3", reps: "10", percent: 70, lift: "press" },
    ]);
  });

  it("fills equipment-led theme requests without duplicating explicit movements", () => {
    const draft = parseWorkoutDescription("Back Squat 3x5, then destroy my legs with smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(names(draft)).toEqual([
      "Back Squat",
      "Smith Machine Squat",
      "Smith Machine Hip Thrust",
      "Smith Machine Calf Raise",
    ]);
    expect(draft.exercises.slice(1).every((exercise) => exercise.suggested)).toBe(true);
  });
});

describe("workout file imports", () => {
  it("parses quoted CSV fields, percentages, lifts, notes, and superset flags", () => {
    const csv = [
      "workout,order,exercise,sets,reps,percent,lift,notes,superset",
      'Bench Day,2,"Bench Press",5,5,82.6%,bench press,"pause, then press",yes',
      'Bench Day,1,"Barbell Row",4,8,,,"strict ""no kip"" reps",no',
    ].join("\n");

    expect(looksLikeCsv(csv)).toBe(true);
    const [benchDay] = parseWorkoutCsv(csv);

    expect(benchDay).toMatchObject({
      id: "bench-day-1",
      name: "Bench Day",
      tags: ["Bench"],
    });
    expect(benchDay.exercises).toMatchObject([
      {
        id: "bench-day-1",
        name: "Bench Press",
        sets: "5",
        reps: "5",
        percent: 83,
        lift: "bench",
        notes: "pause, then press",
        superset: true,
      },
      {
        id: "bench-day-2",
        name: "Barbell Row",
        sets: "4",
        reps: "8",
        percent: null,
        lift: null,
        notes: 'strict "no kip" reps',
        superset: false,
      },
    ]);
  });

  it("rejects templates without the required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("name,sets,reps\nBench Press,3,5")).toThrow(
      /workout.*exercise/i,
    );
  });

  it("imports legacy Anvil tables in configured order with defaults and lift tags", () => {
    const imported = importAnvilTables({
      workouts: [
        { workout: "Deadlift Day", index: 2, deadlift: true, freeweights_only: true },
        { workout: "Bench Day", index: 1, bench: true },
      ],
      workout_details: [
        { title: "Deadlift Day", order: 2, workout: "Lat Pulldown", reps: 10 },
        { title: "Bench Day", order: 1, workout: "Bench Press", bench: true, percent: 80 },
        { title: "Deadlift Day", order: 1, workout: "Deadlift", sets: 1, deadlift: true, superset_2: true },
      ],
    });

    expect(imported.map((item) => item.name)).toEqual(["Bench Day", "Deadlift Day"]);
    expect(imported[0]).toMatchObject({
      id: "bench-day",
      tags: ["Bench"],
      exercises: [{ name: "Bench Press", sets: "3", reps: "8", percent: 80, lift: "bench" }],
    });
    expect(imported[1]).toMatchObject({
      tags: ["Deadlift", "Free weights"],
      exercises: [
        { name: "Deadlift", sets: "1", reps: "8", lift: "deadlift", superset: true },
        { name: "Lat Pulldown", sets: "3", reps: "10", lift: null, superset: false },
      ],
    });
  });
});

describe("recommendations", () => {
  it("classifies mixed lower and upper days as full body instead of a leg day", () => {
    expect(programFocus(program("mixed", ["Back Squat", "Bench Press"]))).toBe("full");
    expect(programFocus(program("legs", ["Leg Press", "Leg Curl", "Calf Raise"]))).toBe("legs");
    expect(programFocus(program("upper", ["Bench Press", "Barbell Row"]))).toBe("upper");
  });

  it("avoids workouts completed in the last 36 hours when choosing the cycle pick", () => {
    const date = dateForFocus("legs");
    const programs = [
      program("recent-legs", ["Back Squat", "Leg Press"]),
      program("fresh-legs", ["Deadlift", "Walking Lunge"]),
      program("push", ["Bench Press", "Overhead Press"]),
    ];

    const pick = recommendation(
      programs,
      [{ id: "history-1", programId: "recent-legs", programName: "Recent legs", finishedAt: date.getTime() - 60_000, durationMs: 1, completedCount: 1, totalCount: 1 }],
      date,
    );

    expect(pick.focus).toBe("legs");
    expect(pick.program?.id).toBe("fresh-legs");
  });
});

describe("superset helpers", () => {
  it("pairs legacy single-flag supersets and labels groups past Z", () => {
    const rows = Array.from({ length: 27 }).flatMap((_, index) => [
      { id: `a-${index}`, superset: true },
      { id: `b-${index}` },
    ]);
    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(info.groups[26]).toMatchObject({ index: 27, letter: "AA", ids: ["a-26", "b-26"] });
    expect(supersetLabel(info, "a-26")).toBe("AA1");
    expect(supersetLabel(info, "b-26")).toBe("AA2");
  });

  it("clears orphan flags when legacy pairing is disabled", () => {
    expect(
      normalizeSupersetFlags(
        [
          { id: "solo", superset: true },
          { id: "plain", superset: false },
        ],
        { pairUp: false },
      ),
    ).toEqual([
      { id: "solo", superset: false },
      { id: "plain", superset: false },
    ]);
  });
});

describe("plate math", () => {
  it("reports the closest achievable weight and shortfall with limited plates", () => {
    expect(plateBreakdown(313, 45, [45, 35, 25, 10, 5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 35, count: 1 },
        { plate: 5, count: 1 },
      ],
      loadedPerSide: 130,
      achieved: 305,
      short: 8,
    });
  });

  it("calculates bar totals and one-rep maxes consistently", () => {
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, [45, 35, 25, 10, 5, 2.5])).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
    expect(oneRepMax(225, 1)).toBe(225);
  });
});
