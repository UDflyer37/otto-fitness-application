import { describe, expect, it } from "vitest";
import { libraryFromPrograms } from "./library";
import { barTotal, oneRepMax, plateBreakdown, STANDARD_PLATES } from "./plates";
import { parseWorkoutDescription } from "./parseWorkout";
import { DEFAULT_PROGRAMS } from "./programs";
import { CYCLE, localDayNumber, programFocus, recommendation, type Focus } from "./recommend";
import { exerciseTarget, isExerciseComplete, resolvedExercise } from "./state";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { Exercise, ExerciseProgress, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const library = libraryFromPrograms(DEFAULT_PROGRAMS);

function exercise(name: string, overrides: Partial<Exercise> = {}): Exercise {
  return {
    id: name.toLowerCase().replace(/\W+/g, "-"),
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

const focusMoves: Record<Focus, string[]> = {
  legs: ["Back Squat"],
  push: ["Bench Press"],
  pull: ["Barbell Row"],
  upper: ["Bench Press", "Barbell Row"],
  full: ["Back Squat", "Bench Press", "Barbell Row"],
};

describe("workout description parser", () => {
  it("normalizes spoken set, rep, and percentage words into editable exercises", () => {
    const parsed = parseWorkoutDescription(
      "Push day: five by five bench press at eighty five percent then three sets of ten overhead press",
      library,
    );

    expect(parsed.name).toBe("Push Day");
    expect(parsed.exercises).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Bench Press",
          sets: "5",
          reps: "5",
          percent: 85,
          lift: "bench",
        }),
        expect.objectContaining({
          name: "Overhead Press",
          sets: "3",
          reps: "10",
          lift: "press",
        }),
      ]),
    );
  });

  it("turns body-part and equipment intent into suggested movement choices", () => {
    const parsed = parseWorkoutDescription("destroy my legs, let's hit the smith machine", library);

    expect(parsed.name).toBe("Leg Day");
    expect(parsed.exercises.length).toBeGreaterThanOrEqual(4);
    expect(parsed.exercises.map((item) => item.name)).toEqual(
      expect.arrayContaining(["Smith Machine Squat", "Smith Machine Hip Thrust"]),
    );
    expect(parsed.exercises.every((item) => item.suggested)).toBe(true);
  });
});

describe("workout CSV import", () => {
  it("honors quoted commas, quoted newlines, aliases, percentages, and supersets", () => {
    const programs = parseWorkoutCsv(`session,order,movement,sets,reps,intensity,focus,note,pair
"Heavy Day",1,"Back Squat",5,5,82.6,squat,"brace, then drive",yes
"Heavy Day",2,"Barbell Row",4,8,,,"keep
strict",true`);

    expect(programs).toHaveLength(1);
    expect(programs[0]).toEqual(
      expect.objectContaining({
        id: "heavy-day-1",
        name: "Heavy Day",
        tags: ["Squat"],
      }),
    );
    expect(programs[0].exercises).toEqual([
      expect.objectContaining({
        id: "heavy-day-1",
        name: "Back Squat",
        sets: "5",
        reps: "5",
        percent: 83,
        lift: "squat",
        notes: "brace, then drive",
        superset: true,
      }),
      expect.objectContaining({
        id: "heavy-day-2",
        name: "Barbell Row",
        sets: "4",
        reps: "8",
        percent: null,
        lift: null,
        notes: "keep\nstrict",
        superset: true,
      }),
    ]);
  });

  it("fails fast when required template columns are missing", () => {
    expect(() => parseWorkoutCsv("program,sets,reps\nDay,3,8")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });
});

describe("superset utilities", () => {
  it("pairs legacy first-row-only flags and labels groups past Z", () => {
    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `a-${index}`, superset: true },
      { id: `b-${index}`, superset: false },
    ]).flat();
    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "a-0")).toBe("A1");
    expect(supersetLabel(info, "b-0")).toBe("A2");
    expect(supersetLabel(info, "a-26")).toBe("AA1");
    expect(supersetLabel(info, "b-26")).toBe("AA2");
  });

  it("clears orphan flags when imports should not infer a partner", () => {
    const normalized = normalizeSupersetFlags(
      [
        { id: "only", superset: true },
        { id: "plain", superset: false },
      ],
      { pairUp: false },
    );

    expect(normalized).toEqual([
      { id: "only", superset: false },
      { id: "plain", superset: false },
    ]);
  });
});

describe("recommendations", () => {
  it("classifies leg press as lower body instead of a push movement", () => {
    expect(programFocus(program("leg press day", ["Leg Press", "Leg Curl"]))).toBe("legs");
  });

  it("avoids recently completed workouts when another matching session exists", () => {
    const date = new Date("2025-06-15T12:00:00");
    const cycleIndex = ((localDayNumber(date) % CYCLE.length) + CYCLE.length) % CYCLE.length;
    const focus = CYCLE[cycleIndex];
    const programs = [
      ...CYCLE.map((entry) => program(`base-${entry}`, focusMoves[entry])),
      program(`${focus}-a`, focusMoves[focus]),
      program(`${focus}-b`, focusMoves[focus]),
      program(`${focus}-c`, focusMoves[focus]),
    ];
    const initial = recommendation(programs, [], date).program;
    expect(initial).not.toBeNull();

    const rerun = recommendation(
      programs,
      [
        {
          id: "recent",
          programId: initial!.id,
          programName: initial!.name,
          finishedAt: date.getTime(),
          durationMs: 1,
          completedCount: 1,
          totalCount: 1,
        },
      ],
      date,
    );

    expect(rerun.focus).toBe(focus);
    expect(rerun.program?.id).not.toBe(initial!.id);
    expect(rerun.program && programFocus(rerun.program)).toBe(focus);
  });
});

describe("plate and session math", () => {
  it("reports achievable plate loads, bar totals, and Epley estimates", () => {
    expect(plateBreakdown(242.5, 45, STANDARD_PLATES)).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 5, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 97.5,
      achieved: 240,
      short: 2.5,
    });
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, STANDARD_PLATES)).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("uses working maxes for targets and never counts skipped work as complete", () => {
    const target = exerciseTarget(
      {
        maxes: { squat: 405, bench: null, deadlift: null, press: null },
        workingMax: true,
        barWeight: 45,
        plates: STANDARD_PLATES,
      },
      exercise("Back Squat", { lift: "squat", percent: 80 }),
    );
    const progress: ExerciseProgress = {
      setsDone: 5,
      skipped: true,
      note: "",
    };

    expect(target).toBe(290);
    expect(isExerciseComplete(exercise("Back Squat", { sets: "5" }), progress)).toBe(false);
  });

  it("resolves mid-session swaps without losing the original note", () => {
    const original = exercise("Back Squat", { notes: "stay tight", lift: "squat", percent: 75 });

    expect(
      resolvedExercise(original, {
        setsDone: 0,
        skipped: false,
        note: "",
        swap: {
          name: "Goblet Squat",
          sets: "4",
          reps: "12",
          percent: null,
          lift: null,
          demo: "goblet-squat",
        },
      }),
    ).toEqual(
      expect.objectContaining({
        id: original.id,
        name: "Goblet Squat",
        sets: "4",
        reps: "12",
        percent: null,
        lift: null,
        notes: "stay tight",
        demo: "goblet-squat",
      }),
    );
  });
});
