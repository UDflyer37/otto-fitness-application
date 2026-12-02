import { describe, expect, it } from "vitest";

import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, plateBreakdown, roundToPlate, STANDARD_PLATES, oneRepMax } from "./plates";
import { CYCLE, localDayNumber, programFocus, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { Exercise, LibraryExercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

function libraryExercise(name: string, overrides: Partial<LibraryExercise> = {}): LibraryExercise {
  return {
    id: name.toLowerCase().replaceAll(/\W+/g, "-"),
    name,
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
    ...overrides,
  };
}

function exercise(name: string, overrides: Partial<Exercise> = {}): Exercise {
  return {
    id: name.toLowerCase().replaceAll(/\W+/g, "-"),
    name,
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
    superset: false,
    ...overrides,
  };
}

function program(id: string, names: string[]): Program {
  return {
    id,
    name: id,
    tags: [],
    exercises: names.map((name) => exercise(name)),
  };
}

function dateForCycleIndex(cycleIndex: number) {
  const date = new Date(2026, 0, 1, 12);
  while (((localDayNumber(date) % CYCLE.length) + CYCLE.length) % CYCLE.length !== cycleIndex) {
    date.setDate(date.getDate() + 1);
  }
  return date;
}

describe("workout description parsing", () => {
  const library = [
    libraryExercise("Bench Press", { sets: "5", reps: "5", lift: "bench" }),
    libraryExercise("Barbell Row", { sets: "4", reps: "8" }),
    libraryExercise("Hammer Curl", { sets: "3", reps: "10" }),
    libraryExercise("Back Squat", { sets: "5", reps: "5", lift: "squat" }),
    libraryExercise("Leg Press", { sets: "3", reps: "12" }),
  ];

  it("normalizes spoken numbers and keeps explicit movements editable", () => {
    const draft = parseWorkoutDescription(
      "push day: five by five bench press at eighty percent then three sets of ten barbell row then hammer curls for twelve reps",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises).toHaveLength(3);
    expect(draft.exercises.map((item) => item.name)).toEqual([
      "Bench Press",
      "Barbell Row",
      "Hammer Curl",
    ]);
    expect(draft.exercises[0]).toMatchObject({
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
    });
    expect(draft.exercises[1]).toMatchObject({ sets: "3", reps: "10" });
    expect(draft.exercises[2]).toMatchObject({ sets: "3", reps: "12" });
    expect(draft.exercises.some((item) => item.suggested)).toBe(false);
  });

  it("turns body-part and equipment intent into deterministic suggestions", () => {
    const draft = parseWorkoutDescription("destroy my legs on the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises.map((item) => item.name).slice(0, 3)).toEqual([
      "Smith Machine Squat",
      "Smith Machine Hip Thrust",
      "Smith Machine Calf Raise",
    ]);
    expect(draft.exercises).toHaveLength(6);
    expect(draft.exercises.every((item) => item.suggested)).toBe(true);
  });
});

describe("workout CSV import", () => {
  it("handles quoted fields, grouped workouts, percentages, lifts, and superset flags", () => {
    const programs = parseWorkoutCsv(`workout,exercise,sets,reps,percent,lift,notes,superset
"Day, One",Bench Press,5,5,80%,bench,"pause, then press",yes
"Day, One",Barbell Row,4,8,,,"line one
line two",no`);

    expect(programs).toHaveLength(1);
    expect(programs[0]).toMatchObject({
      name: "Day, One",
      tags: ["Bench"],
    });
    expect(programs[0].exercises[0]).toMatchObject({
      id: "day-one-1",
      name: "Bench Press",
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
      notes: "pause, then press",
      superset: true,
    });
    expect(programs[0].exercises[1]).toMatchObject({
      id: "day-one-2",
      name: "Barbell Row",
      notes: "line one\nline two",
      superset: false,
    });
  });

  it("rejects files without required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("workout,sets,reps\nUpper,3,10")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });
});

describe("superset normalization", () => {
  it("pairs legacy single flags and labels groups beyond Z", () => {
    const rows = Array.from({ length: 27 }).flatMap((_, index) => [
      { id: `${index}-a`, superset: true },
      { id: `${index}-b`, superset: false },
    ]);

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "0-a")).toBe("A1");
    expect(supersetLabel(info, "0-b")).toBe("A2");
    expect(supersetLabel(info, "26-a")).toBe("AA1");
    expect(supersetLabel(info, "26-b")).toBe("AA2");
  });

  it("clears orphan superset flags so saved data stays consistent", () => {
    expect(normalizeSupersetFlags([{ id: "only", superset: true }])).toEqual([
      { id: "only", superset: false },
    ]);
  });
});

describe("recommendations", () => {
  it("classifies leg press as lower body rather than push", () => {
    expect(programFocus(program("leg-press", ["Leg Press"]))).toBe("legs");
  });

  it("does not recommend a recently completed workout for the same cycle slot", () => {
    const date = dateForCycleIndex(0);
    const programs = [
      program("leg-press", ["Leg Press"]),
      program("squat-day", ["Back Squat"]),
      program("push-day", ["Bench Press"]),
      program("pull-day", ["Barbell Row"]),
      program("upper-day", ["Bench Press", "Barbell Row"]),
      program("full-day", ["Back Squat", "Bench Press", "Barbell Row"]),
    ];

    const pick = recommendation(
      programs,
      [
        {
          id: "recent",
          programId: "leg-press",
          programName: "Leg Press",
          finishedAt: date.getTime() - 60 * 60 * 1000,
          durationMs: 30 * 60 * 1000,
          completedCount: 1,
          totalCount: 1,
        },
      ],
      date,
    );

    expect(pick.focus).toBe("legs");
    expect(pick.program?.id).toBe("squat-day");
  });
});

describe("plate calculations", () => {
  it("reports the closest achievable load and shortage when plates cannot hit target exactly", () => {
    expect(plateBreakdown(383, 45, STANDARD_PLATES)).toEqual({
      loads: [
        { plate: 45, count: 3 },
        { plate: 25, count: 1 },
        { plate: 5, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 167.5,
      achieved: 380,
      short: 3,
    });
  });

  it("rounds targets, totals loaded plates, and estimates one-rep maxes", () => {
    expect(roundToPlate(232)).toBe(230);
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, STANDARD_PLATES)).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
  });
});
