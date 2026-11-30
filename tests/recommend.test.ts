import assert from "node:assert/strict";
import test from "node:test";
import {
  CYCLE,
  localDayNumber,
  programFocus,
  recommendation,
  type Focus,
} from "../lib/recommend";
import type { Program } from "../lib/types";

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
  const start = new Date(2026, 0, 1, 12);
  const target = CYCLE.indexOf(focus);
  const offset = (target - (localDayNumber(start) % CYCLE.length) + CYCLE.length) % CYCLE.length;
  return new Date(2026, 0, 1 + offset, 12);
}

test("classifies mixed movement programs by their dominant training focus", () => {
  assert.equal(programFocus(program("legs", "Legs", ["Back Squat", "Romanian Deadlift"])), "legs");
  assert.equal(programFocus(program("upper", "Upper", ["Bench Press", "Barbell Row"])), "upper");
  assert.equal(programFocus(program("full", "Full", ["Back Squat", "Bench Press", "Barbell Row"])), "full");
  assert.equal(programFocus(program("feel", "By feel", ["Sled Push"])), "full");
});

test("does not recommend a workout that was completed recently when another option fits", () => {
  const date = dateForFocus("legs");
  const recent = program("recent-legs", "Recent Legs", ["Back Squat", "Romanian Deadlift"]);
  const next = program("next-legs", "Next Legs", ["Deadlift", "Leg Press"]);
  const full = program("full", "Full Body", ["Back Squat", "Bench Press", "Barbell Row"]);

  const result = recommendation(
    [recent, next, full],
    [
      {
        id: "history-1",
        programId: recent.id,
        programName: recent.name,
        finishedAt: date.getTime() - 60 * 60 * 1000,
        durationMs: 45 * 60 * 1000,
        completedCount: 3,
        totalCount: 3,
      },
    ],
    date,
  );

  assert.equal(result.focus, "legs");
  assert.equal(result.program?.id, "next-legs");
});
