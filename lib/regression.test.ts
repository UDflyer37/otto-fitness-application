import { describe, expect, it } from "vitest";
import { libraryFromPrograms } from "./library";
import { plateBreakdown, barTotal, oneRepMax } from "./plates";
import { DEFAULT_PROGRAMS, importAnvilTables } from "./programs";
import { parseWorkoutDescription } from "./parseWorkout";
import { CYCLE, localDayNumber, programFocus, recommendation } from "./recommend";
import { isExerciseComplete, isExerciseDone, resolvedExercise, exerciseTarget } from "./state";
import { supersetInfo, supersetLabel, normalizeSupersetFlags } from "./supersets";
import type { Exercise, Program } from "./types";
import { parseWorkoutCsv } from "./workoutFile";

const library = libraryFromPrograms(DEFAULT_PROGRAMS);

function program(id: string, name: string, exerciseNames: string[]): Program {
  return {
    id,
    name,
    tags: [],
    exercises: exerciseNames.map((exerciseName, index) => ({
      id: `${id}-${index}`,
      name: exerciseName,
      sets: "3",
      reps: "8",
      percent: null,
      lift: null,
      superset: false,
    })),
  };
}

function dateForFocus(focus: (typeof CYCLE)[number]) {
  const start = new Date("2026-01-01T12:00:00");
  for (let offset = 0; offset < CYCLE.length * 2; offset += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + offset);
    if (CYCLE[localDayNumber(date) % CYCLE.length] === focus) return date;
  }
  throw new Error(`No date found for ${focus}`);
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers into structured lift prescriptions", () => {
    const parsed = parseWorkoutDescription(
      "Tuesday squat day: five by five back squat at eighty percent, then three by eight barbell row, 3x10 hammer curl at 60%",
      library,
    );

    expect(parsed.name).toBe("Tuesday squat day");
    expect(parsed.exercises).toHaveLength(3);
    expect(parsed.exercises[0]).toMatchObject({
      name: "Back Squat",
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "squat",
    });
    expect(parsed.exercises[1]).toMatchObject({ name: "Barbell Row", sets: "3", reps: "8" });
    expect(parsed.exercises[2]).toMatchObject({ name: "Hammer Curl", sets: "3", reps: "10", percent: 60 });
  });

  it("fills intent-only equipment requests with suggested movements", () => {
    const parsed = parseWorkoutDescription("destroy my legs. let's hit the smith machine", library);

    expect(parsed.name).toBe("Leg Day");
    expect(parsed.exercises.length).toBeGreaterThanOrEqual(3);
    expect(parsed.exercises[0]).toMatchObject({
      name: "Smith Machine Squat",
      sets: "3",
      reps: "8",
      lift: "squat",
      suggested: true,
    });
    expect(parsed.exercises.map((exercise) => exercise.name)).toContain("Smith Machine Hip Thrust");
  });
});

describe("workout file imports", () => {
  it("imports quoted CSV fields, percentages, lifts, supersets, and tags", () => {
    const csv = [
      "workout,order,exercise,sets,reps,percent,lift,notes,superset",
      'Heavy Day,2,"Back Squat",5,5,80%,squat,"keep, tight",true',
      'Heavy Day,1,"Bench Press",3,8,70,bench,"pause ""softly""",false',
      'Pump,"","Hammer Curl",3,12,,,,"yes"',
      'Pump,"","Cable Pushdown",3,15,,,,',
    ].join("\n");

    const programs = parseWorkoutCsv(csv);

    expect(programs).toHaveLength(2);
    expect(programs[0].name).toBe("Heavy Day");
    expect(programs[0].tags).toEqual(["Squat", "Bench"]);
    expect(programs[0].exercises[0]).toMatchObject({
      id: "heavy-day-1",
      name: "Back Squat",
      percent: 80,
      lift: "squat",
      notes: "keep, tight",
      superset: true,
    });
    expect(programs[0].exercises[1]).toMatchObject({ notes: 'pause "softly"', percent: 70 });
    expect(programs[1].tags).toEqual(["Free weights"]);
    expect(programs[1].exercises[0]).toMatchObject({ id: "pump-3", superset: true });
  });

  it("rejects CSV files missing the required workout or exercise columns", () => {
    expect(() => parseWorkoutCsv("workout,sets\nLeg Day,3")).toThrow(
      'The template needs a "workout" column and an "exercise" column',
    );
  });

  it("normalizes legacy Anvil tables by workout order and detail defaults", () => {
    const programs = importAnvilTables({
      workouts: [
        { workout: "Bench Day", index: 2, bench: true },
        { workout: "Squat Day", index: 1, squat: true, freeweights_only: true },
      ],
      workout_details: [
        { title: "Squat Day", order: 2, workout: "Pause Squat", squat: true, percent: 70, superset_2: true },
        { title: "Squat Day", order: 1, workout: "Back Squat", squat: true, sets: 5, reps: 3 },
        { title: "Bench Day", order: 1, workout: "Bench Press", bench: true, reps: null },
      ],
    });

    expect(programs.map((entry) => entry.name)).toEqual(["Squat Day", "Bench Day"]);
    expect(programs[0].tags).toEqual(["Squat", "Free weights"]);
    expect(programs[0].exercises.map((exercise) => exercise.name)).toEqual(["Back Squat", "Pause Squat"]);
    expect(programs[0].exercises[0]).toMatchObject({ sets: "5", reps: "3", lift: "squat" });
    expect(programs[0].exercises[1]).toMatchObject({ percent: 70, superset: true });
    expect(programs[1].exercises[0]).toMatchObject({ reps: "8", lift: "bench" });
  });
});

describe("superset grouping", () => {
  it("pairs legacy single-flag supersets and clears orphan flags", () => {
    const rows = [
      { id: "a", superset: true },
      { id: "b", superset: false },
      { id: "c", superset: true },
    ];

    const info = supersetInfo(rows);

    expect(info.groups).toEqual([{ index: 1, letter: "A", ids: ["a", "b"] }]);
    expect(supersetLabel(info, "a")).toBe("A1");
    expect(supersetLabel(info, "b")).toBe("A2");
    expect(supersetLabel(info, "c")).toBeNull();
    expect(normalizeSupersetFlags(rows)).toEqual([
      { id: "a", superset: true },
      { id: "b", superset: true },
      { id: "c", superset: false },
    ]);
  });

  it("continues labels after Z for large imported sessions", () => {
    const rows = Array.from({ length: 54 }, (_, index) => ({
      id: `row-${index}`,
      superset: index % 2 === 0,
    }));

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(info.groups[25]).toMatchObject({ letter: "Z", ids: ["row-50", "row-51"] });
    expect(info.groups[26]).toMatchObject({ letter: "AA", ids: ["row-52", "row-53"] });
    expect(supersetLabel(info, "row-53")).toBe("AA2");
  });
});

describe("recommendations", () => {
  it("classifies leg press as lower body before generic press matching", () => {
    expect(programFocus(program("leg-press", "Leg Press Day", ["Leg Press", "Leg Curl"]))).toBe("legs");
    expect(programFocus(program("upper", "Upper Day", ["Bench Press", "Barbell Row"]))).toBe("upper");
    expect(programFocus(program("balanced", "Full Day", ["Back Squat", "Bench Press", "Barbell Row"]))).toBe("full");
  });

  it("avoids recently finished workouts when picking today's recommendation", () => {
    const date = dateForFocus("legs");
    const programs = [
      program("legs-a", "Legs A", ["Back Squat", "Romanian Deadlift"]),
      program("legs-b", "Legs B", ["Leg Press", "Leg Curl"]),
      program("legs-c", "Legs C", ["Front Squat", "Walking Lunge"]),
      program("push-a", "Push A", ["Bench Press"]),
    ];

    const rec = recommendation(
      programs,
      [{ id: "history-1", programId: "legs-a", programName: "Legs A", finishedAt: date.getTime() - 60_000, durationMs: 1, completedCount: 1, totalCount: 1 }],
      date,
    );

    expect(rec.focus).toBe("legs");
    expect(rec.program?.id).not.toBe("legs-a");
  });
});

describe("plate and session calculations", () => {
  it("calculates achievable bar loads and 1RM estimates", () => {
    expect(plateBreakdown(250, 45, [45, 25, 10, 5, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 10, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 102.5,
      achieved: 250,
      short: 0,
    });
    expect(plateBreakdown(253, 45, [45, 25, 10, 5])).toMatchObject({ achieved: 245, short: 8 });
    expect(barTotal({ 45: 2, 10: 1 }, 45, [45, 35, 25, 10, 5])).toBe(245);
    expect(oneRepMax(225, 5)).toBe(263);
  });

  it("keeps skipped work out of completion while still advancing the session", () => {
    const exercise: Exercise = {
      id: "squat",
      name: "Back Squat",
      sets: "3-4",
      reps: "5",
      percent: 80,
      lift: "squat",
      superset: false,
    };

    expect(isExerciseComplete(exercise, { setsDone: 3, skipped: false, note: "" })).toBe(true);
    expect(isExerciseComplete(exercise, { setsDone: 99, skipped: true, note: "" })).toBe(false);
    expect(isExerciseDone(exercise, { setsDone: 0, skipped: true, note: "" })).toBe(true);
  });

  it("resolves swapped exercises before computing targets", () => {
    const original: Exercise = {
      id: "lift",
      name: "Back Squat",
      sets: "3",
      reps: "5",
      percent: 80,
      lift: "squat",
      superset: false,
    };

    const swapped = resolvedExercise(original, {
      setsDone: 0,
      skipped: false,
      note: "",
      swap: { name: "Bench Press", sets: "5", reps: "5", percent: 70, lift: "bench" },
    });

    expect(swapped).toMatchObject({ name: "Bench Press", sets: "5", percent: 70, lift: "bench" });
    expect(
      exerciseTarget(
        {
          maxes: { squat: 405, bench: 225, deadlift: null, press: null },
          workingMax: true,
          barWeight: 45,
          plates: [45, 25, 10, 5],
        },
        swapped,
      ),
    ).toBe(140);
  });
});
