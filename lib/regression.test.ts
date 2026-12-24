import { describe, expect, it } from "vitest";
import { parseWorkoutDescription } from "./parseWorkout";
import { parseWorkoutCsv } from "./workoutFile";
import { barTotal, oneRepMax, plateBreakdown } from "./plates";
import { programFocus, recommendation, localDayNumber, type Focus } from "./recommend";
import { normalizeSupersetFlags, supersetInfo, supersetLabel } from "./supersets";
import type { LibraryExercise, Program } from "./types";

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" },
  { id: "press", name: "Overhead Press", sets: "3", reps: "5", percent: 70, lift: "press" },
  { id: "squat", name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
  { id: "row", name: "Barbell Row", sets: "4", reps: "8", percent: null, lift: null },
];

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

function dateForFocus(focus: Focus) {
  const start = new Date(2026, 0, 1);
  for (let offset = 0; offset < 14; offset += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + offset);
    if (["legs", "push", "pull", "upper", "full"][localDayNumber(date) % 5] === focus) return date;
  }
  throw new Error(`No date found for ${focus}`);
}

describe("parseWorkoutDescription", () => {
  it("normalizes spoken numbers, day titles, library names, and percentages", () => {
    const result = parseWorkoutDescription(
      "push day: five by five bench at eighty percent, then three by eight overhead press",
      library,
    );

    expect(result.name).toBe("Push Day");
    expect(result.exercises).toMatchObject([
      { name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
      { name: "Overhead Press", sets: "3", reps: "8", percent: 70, lift: "press" },
    ]);
  });

  it("turns body-part and equipment intent into bounded suggested movements", () => {
    const result = parseWorkoutDescription("destroy my legs with the smith machine", library);

    expect(result.name).toBe("Leg Day");
    expect(result.exercises).toHaveLength(6);
    expect(result.exercises.slice(0, 3)).toMatchObject([
      { name: "Smith Machine Squat", suggested: true },
      { name: "Smith Machine Hip Thrust", suggested: true },
      { name: "Smith Machine Calf Raise", suggested: true },
    ]);
    expect(new Set(result.exercises.map((exercise) => exercise.name)).size).toBe(result.exercises.length);
  });
});

describe("parseWorkoutCsv", () => {
  it("honors quoted commas and newlines while grouping workouts and deriving tags", () => {
    const csv = [
      "\uFEFFWorkout,Exercise,Sets,Reps,Percent,Lift,Notes,Superset",
      'Lower,Back Squat,5,5,82.4,squat,"tempo, controlled",yes',
      'Lower,Romanian Deadlift,3,8,,dead,"brace\nhard",no',
      "Push,Bench Press,4,6,75%,bench,,false",
    ].join("\n");

    const programs = parseWorkoutCsv(csv);

    expect(programs).toHaveLength(2);
    expect(programs[0]).toMatchObject({
      id: "lower-1",
      name: "Lower",
      tags: ["Squat", "Deadlift"],
    });
    expect(programs[0].exercises).toMatchObject([
      { id: "lower-1", name: "Back Squat", percent: 82, lift: "squat", notes: "tempo, controlled", superset: true },
      { id: "lower-2", name: "Romanian Deadlift", percent: null, lift: "deadlift", notes: "brace\nhard" },
    ]);
    expect(programs[1]).toMatchObject({ name: "Push", tags: ["Bench"] });
  });

  it("rejects files missing the required workout and exercise headers", () => {
    expect(() => parseWorkoutCsv("Title,Move\nA,Bench Press")).toThrow(
      /workout.*exercise/i,
    );
  });
});

describe("recommendation", () => {
  it("classifies leg press as lower body before matching press movements", () => {
    expect(programFocus(program("leg-press", "Leg Press Day", ["Leg Press"]))).toBe("legs");
  });

  it("avoids recently completed workouts when selecting the current cycle pick", () => {
    const date = dateForFocus("legs");
    const programs = [
      program("legs-a", "Lower A", ["Back Squat", "Romanian Deadlift"]),
      program("legs-b", "Lower B", ["Leg Press", "Walking Lunge"]),
      program("push", "Push", ["Bench Press", "Overhead Press"]),
      program("pull", "Pull", ["Barbell Row", "Lat Pulldown"]),
      program("upper", "Upper", ["Bench Press", "Barbell Row"]),
      program("full", "Full", ["Back Squat", "Bench Press", "Barbell Row"]),
    ];

    const result = recommendation(
      programs,
      [{ id: "history", programId: "legs-a", programName: "Lower A", finishedAt: date.getTime(), durationMs: 1, completedCount: 1, totalCount: 1 }],
      date,
    );

    expect(result.focus).toBe("legs");
    expect(result.program?.id).toBe("legs-b");
  });
});

describe("supersets", () => {
  it("pairs legacy single-flag supersets and labels groups past Z", () => {
    const rows = Array.from({ length: 27 }, (_unused, index) => [
      { id: `g${index + 1}-a`, superset: true },
      { id: `g${index + 1}-b`, superset: false },
    ]).flat();

    const info = supersetInfo(rows);

    expect(info.groups).toHaveLength(27);
    expect(supersetLabel(info, "g1-a")).toBe("A1");
    expect(supersetLabel(info, "g1-b")).toBe("A2");
    expect(supersetLabel(info, "g27-a")).toBe("AA1");
    expect(supersetLabel(info, "g27-b")).toBe("AA2");
  });

  it("clears orphan flags when strict pairing is requested", () => {
    expect(normalizeSupersetFlags([{ id: "solo", superset: true }], { pairUp: false })).toEqual([
      { id: "solo", superset: false },
    ]);
  });
});

describe("plate math", () => {
  it("reports the closest achievable load and per-side shortfall", () => {
    expect(plateBreakdown(302, 45, [45, 25, 10, 5, 2.5])).toEqual({
      loads: [
        { plate: 45, count: 2 },
        { plate: 25, count: 1 },
        { plate: 10, count: 1 },
        { plate: 2.5, count: 1 },
      ],
      loadedPerSide: 127.5,
      achieved: 300,
      short: 2,
    });
  });

  it("totals bars and estimates one-rep maxes from common gym inputs", () => {
    expect(barTotal({ 45: 2, 25: 1, 10: 1 }, 45, [45, 25, 10, 5, 2.5])).toBe(295);
    expect(oneRepMax(225, 5)).toBe(263);
  });
});
