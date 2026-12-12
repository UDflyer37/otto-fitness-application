import { describe, expect, it } from "vitest";
import { parseCount, libraryFromPrograms } from "./library";
import { DEFAULT_PROGRAMS, importAnvilTables } from "./programs";
import { parseWorkoutDescription } from "./parseWorkout";
import { parseWorkoutCsv } from "./workoutFile";
import { plateBreakdown, barTotal, oneRepMax } from "./plates";
import { recommendation, programFocus } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { Program } from "./types";

const library = libraryFromPrograms(DEFAULT_PROGRAMS);

function program(id: string, name: string, exercises: string[]): Program {
  return {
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
  };
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers, title lines, percentages, and AMRAP prescriptions", () => {
    const draft = parseWorkoutDescription(
      "Workout: Push day\nfive by five bench at eighty five percent; three sets of ten overhead press; pull-up AMRAP",
      library,
    );

    expect(draft.name).toBe("Push Day");
    expect(draft.exercises.map((exercise) => exercise.name)).toEqual([
      "Barbell Bench Press",
      "Overhead Press",
      "Pull-Up",
    ]);
    expect(draft.exercises[0]).toMatchObject({ sets: "5", reps: "5", percent: 85, lift: "bench" });
    expect(draft.exercises[2]).toMatchObject({ reps: "AMRAP" });
  });

  it("turns equipment-and-body-part intent into specific suggested movements", () => {
    const draft = parseWorkoutDescription("destroy my legs on the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises.slice(0, 3).map((exercise) => exercise.name)).toEqual([
      "Smith Machine Squat",
      "Smith Machine Hip Thrust",
      "Smith Machine Calf Raise",
    ]);
    expect(draft.exercises.every((exercise) => exercise.suggested)).toBe(true);
  });
});

describe("file imports", () => {
  it("parses CSV aliases, escaped quotes, quoted newlines, percentages, and inferred tags", () => {
    const imported = parseWorkoutCsv(
      [
        "Day,Movement,Sets,Reps,Percentage,Focus,Notes,Superset",
        '"Hypertrophy, A","Bench Press",4,8,72.6,bench,"pause ""one"" count",yes',
        '"Hypertrophy, A","Cable Row",3,12,,,"line one\nline two",true',
        "Lower,Back Squat,5,5,80,squat,,",
      ].join("\n"),
    );

    expect(imported).toHaveLength(2);
    expect(imported[0].name).toBe("Hypertrophy, A");
    expect(imported[0].tags).toEqual(["Bench"]);
    expect(imported[0].exercises[0]).toMatchObject({
      name: "Bench Press",
      percent: 73,
      lift: "bench",
      notes: 'pause "one" count',
      superset: true,
    });
    expect(imported[0].exercises[1].notes).toBe("line one\nline two");
    expect(imported[1].tags).toEqual(["Squat"]);
  });

  it("imports legacy Anvil tables in workout and detail order with defaults and old superset flags", () => {
    const imported = importAnvilTables({
      workouts: [
        { workout: "B Day", index: 2, deadlift: true },
        { workout: "A Day", index: 1, bench: true, freeweights_only: true },
      ],
      workout_details: [
        { title: "A Day", order: 2, workout: "Row", reps: 10, superset_2: true },
        { title: "A Day", order: 1, workout: "Bench Press", sets: 5, reps: 5, bench: true },
        { title: "B Day", order: 1, workout: "Deadlift", percent: 85, deadlift: true },
      ],
    });

    expect(imported.map((item) => item.name)).toEqual(["A Day", "B Day"]);
    expect(imported[0].tags).toEqual(["Bench", "Free weights"]);
    expect(imported[0].exercises.map((exercise) => exercise.name)).toEqual(["Bench Press", "Row"]);
    expect(imported[0].exercises[1]).toMatchObject({ sets: "3", reps: "10", superset: true });
    expect(imported[1].exercises[0]).toMatchObject({ reps: "8", percent: 85, lift: "deadlift" });
  });
});

describe("program utilities", () => {
  it("keeps the plainest library prescription while stripping stage suffixes", () => {
    const items = libraryFromPrograms([
      {
        ...program("a", "Stage work", ["Back Squat (T1)"]),
        exercises: [
          {
            ...program("a", "Stage work", ["Back Squat (T1)"]).exercises[0],
            reps: "3+",
            percent: 85,
          },
        ],
      },
      {
        ...program("b", "Plain work", ["Back Squat"]),
        exercises: [
          {
            ...program("b", "Plain work", ["Back Squat"]).exercises[0],
            sets: "5",
            reps: "5",
            percent: null,
            lift: "squat",
          },
        ],
      },
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: null });
  });

  it("clamps parsed set counts from ranges and invalid text", () => {
    expect(parseCount("3-4", 2)).toBe(3);
    expect(parseCount("0", 2)).toBe(1);
    expect(parseCount("99", 2)).toBe(50);
    expect(parseCount("AMRAP", 2)).toBe(2);
  });
});

describe("recommendations", () => {
  it("classifies mixed movement days and avoids recently completed workouts", () => {
    const push = program("push", "Push", ["Bench Press", "Overhead Press"]);
    const upper = program("upper", "Upper", ["Bench Press", "Barbell Row"]);
    const lower = program("lower", "Lower", ["Back Squat", "Romanian Deadlift"]);
    const date = new Date(1970, 0, 1);

    expect(programFocus(program("full", "Full", ["Back Squat", "Bench Press", "Barbell Row"]))).toBe("full");

    const pick = recommendation(
      [push, upper, lower],
      [{ id: "h1", programId: "lower", programName: "Lower", finishedAt: date.getTime() - 60_000, durationMs: 1, completedCount: 1, totalCount: 1 }],
      date,
    );

    expect(pick.focus).toBe("legs");
    expect(pick.program?.id).not.toBe("lower");
  });
});

describe("supersets and plate math", () => {
  it("normalizes legacy and orphaned superset flags and labels groups past Z", () => {
    const legacy = normalizeSupersetFlags([{ id: "a", superset: true }, { id: "b" }, { id: "c", superset: true }]);
    expect(legacy.map((row) => row.superset)).toEqual([true, true, false]);

    const rows = Array.from({ length: 27 }, (_, index) => [
      { id: `group-${index}-a`, superset: true },
      { id: `group-${index}-b` },
    ]).flat();
    const info = supersetInfo(rows);
    expect(supersetLabel(info, "group-0-a")).toBe("A1");
    expect(supersetLabel(info, "group-26-b")).toBe("AA2");
  });

  it("calculates achievable plate loads, bar totals, and estimated one-rep maxes", () => {
    expect(plateBreakdown(275, 45, [45, 25, 10, 5])).toEqual({
      loads: [{ plate: 45, count: 2 }, { plate: 25, count: 1 }],
      loadedPerSide: 115,
      achieved: 275,
      short: 0,
    });
    expect(plateBreakdown(230, 45, [45, 25, 10, 5])).toMatchObject({ achieved: 225, short: 5 });
    expect(barTotal({ 45: 1, 10: 2 }, 45, [45, 25, 10, 5])).toBe(175);
    expect(oneRepMax(225, 5)).toBe(263);
  });
});
