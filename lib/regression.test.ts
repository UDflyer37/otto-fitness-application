import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { CYCLE, localDayNumber, programFocus, recommendation } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import { parseWorkoutCsv } from "./workoutFile";
import type { LibraryExercise, Program } from "./types";

function exercise(name: string) {
  return {
    id: name.toLowerCase().replace(/\W+/g, "-"),
    name,
    sets: "3",
    reps: "8",
    percent: null,
    lift: null,
    superset: false,
  };
}

function program(id: string, names: string[]): Program {
  return {
    id,
    name: id,
    tags: [],
    exercises: names.map(exercise),
  };
}

const library: LibraryExercise[] = [
  { id: "back-squat", name: "Back Squat", sets: "5", reps: "5", percent: 75, lift: "squat" },
  { id: "rdl", name: "Romanian Deadlift", sets: "3", reps: "8", percent: null, lift: "deadlift" },
  { id: "smith-squat", name: "Smith Machine Squat", sets: "3", reps: "8", percent: null, lift: "squat" },
  { id: "smith-bench", name: "Smith Machine Bench Press", sets: "3", reps: "8", percent: null, lift: "bench" },
  { id: "smith-row", name: "Smith Machine Row", sets: "3", reps: "10", percent: null, lift: null },
  { id: "leg-press", name: "Leg Press", sets: "4", reps: "10", percent: null, lift: "squat" },
];

function dateForCycleFocus(focus: (typeof CYCLE)[number]) {
  for (let offset = 0; offset < CYCLE.length * 2; offset += 1) {
    const date = new Date(2026, 0, 1 + offset, 12);
    if (CYCLE[localDayNumber(date) % CYCLE.length] === focus) return date;
  }
  throw new Error(`Could not find ${focus} cycle date`);
}

describe("workout description parsing", () => {
  it("normalizes spoken numbers and keeps explicit workout prescriptions", () => {
    const draft = parseWorkoutDescription(
      "Leg day: five by five back squat at eighty percent, then 3 sets of 10 Romanian deadlift",
      library,
    );

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises).toMatchObject([
      { name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
      { name: "Romanian Deadlift", sets: "3", reps: "10", percent: null, lift: "deadlift" },
    ]);
  });

  it("turns body-part and equipment intent into suggested movements", () => {
    const draft = parseWorkoutDescription("destroy my legs, let's hit the smith machine", library);

    expect(draft.name).toBe("Leg Day");
    expect(draft.exercises.map((item) => item.name)).toEqual([
      "Smith Machine Squat",
      "Smith Machine Hip Thrust",
      "Smith Machine Calf Raise",
      "Back Squat",
      "Romanian Deadlift",
      "Leg Press",
    ]);
    expect(draft.exercises.every((item) => item.suggested)).toBe(true);
  });
});

describe("workout CSV import", () => {
  it("honors quoted fields, defaults blanks, maps lifts, and groups sessions", () => {
    const programs = parseWorkoutCsv(
      [
        "workout,order,exercise,sets,reps,percent,lift,notes,superset",
        'Heavy day,2,Back Squat,5,5,82.4,squat,"Stay tight',
        'through the hole",true',
        "Heavy day,1,Romanian Deadlift,,8,,dead,,",
        "Upper day,,Bench Press,3,10,70,bench,,false",
      ].join("\n"),
    );

    expect(programs).toHaveLength(2);
    expect(programs[0]).toMatchObject({
      id: "heavy-day-1",
      name: "Heavy day",
      tags: ["Squat", "Deadlift"],
    });
    expect(programs[0].exercises).toMatchObject([
      {
        id: "heavy-day-1",
        name: "Back Squat",
        sets: "5",
        reps: "5",
        percent: 82,
        lift: "squat",
        notes: "Stay tight\nthrough the hole",
        superset: true,
      },
      {
        id: "heavy-day-2",
        name: "Romanian Deadlift",
        sets: "3",
        reps: "8",
        percent: null,
        lift: "deadlift",
        superset: false,
      },
    ]);
    expect(programs[1].tags).toEqual(["Bench"]);
  });

  it("rejects files missing the required workout and exercise columns", () => {
    expect(() => parseWorkoutCsv("session_name,lift\nA,Back Squat")).toThrow(
      /workout.*exercise/i,
    );
  });
});

describe("recommendations", () => {
  it("classifies leg press as legs before press logic and upper days as push plus pull", () => {
    expect(programFocus(program("legs", ["Leg Press", "Standing Calf Raise"]))).toBe("legs");
    expect(programFocus(program("upper", ["Bench Press", "Barbell Row"]))).toBe("upper");
    expect(programFocus(program("full", ["Back Squat", "Bench Press", "Barbell Row"]))).toBe("full");
  });

  it("avoids a workout completed in the last 36 hours when choosing today's focus", () => {
    const date = dateForCycleFocus("legs");
    const recentLegs = program("recent-legs", ["Back Squat", "Romanian Deadlift"]);
    const freshLegs = program("fresh-legs", ["Leg Press", "Walking Lunge"]);

    const result = recommendation(
      [recentLegs, freshLegs, program("push", ["Bench Press"]), program("pull", ["Barbell Row"])],
      [{ id: "h1", programId: recentLegs.id, programName: recentLegs.name, finishedAt: date.getTime() - 3_600_000, durationMs: 1, completedCount: 1, totalCount: 1 }],
      date,
    );

    expect(result.focus).toBe("legs");
    expect(result.program?.id).toBe("fresh-legs");
  });
});

describe("supersets", () => {
  it("normalizes legacy first-row-only flags while clearing lonely flags", () => {
    expect(
      normalizeSupersetFlags([
        { id: "a", superset: true },
        { id: "b", superset: false },
        { id: "c", superset: true },
      ]),
    ).toEqual([
      { id: "a", superset: true },
      { id: "b", superset: true },
      { id: "c", superset: false },
    ]);
  });

  it("labels groups past Z with spreadsheet-style letters", () => {
    const rows = Array.from({ length: 54 }, (_, index) => ({
      id: `move-${index + 1}`,
      superset: index % 2 === 0,
    }));
    const info = supersetInfo(rows);

    expect(info.groups[26]).toMatchObject({ index: 27, letter: "AA" });
    expect(supersetLabel(info, "move-53")).toBe("AA1");
    expect(supersetLabel(info, "move-54")).toBe("AA2");
  });
});

describe("plate math", () => {
  it("reports the closest achievable load without overstating a missing plate", () => {
    expect(plateBreakdown(103, 45, [25, 10, 5])).toEqual({
      loads: [{ plate: 25, count: 1 }],
      loadedPerSide: 25,
      achieved: 95,
      short: 8,
    });
  });

  it("totals plates per side and estimates one-rep maxes", () => {
    expect(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, [45, 10, 2.5])).toBe(250);
    expect(oneRepMax(225, 5)).toBe(263);
  });
});
