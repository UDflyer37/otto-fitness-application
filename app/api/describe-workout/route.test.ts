import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import type { LibraryExercise } from "@/lib/types";

const ORIGINAL_ENV = { ...process.env };

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" },
  { id: "squat", name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" },
];

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/describe-workout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function readJson(response: Response) {
  return (await response.json()) as Record<string, unknown>;
}

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/describe-workout", () => {
  it("rejects invalid or empty JSON input before any AI call", async () => {
    vi.stubGlobal("fetch", vi.fn());

    const invalid = await POST(new Request("http://localhost/api/describe-workout", {
      method: "POST",
      body: "{",
    }));
    const empty = await POST(jsonRequest({ text: "   ", library }));

    expect(invalid.status).toBe(400);
    expect(await readJson(invalid)).toEqual({ error: "Send JSON." });
    expect(empty.status).toBe(400);
    expect(await readJson(empty)).toEqual({ error: "Describe the workout first." });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the deterministic parser when no API key is configured", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENLLM_API_KEY;
    delete process.env.OPENLLM_ENDPOINT;
    vi.stubGlobal("fetch", vi.fn());

    const response = await POST(jsonRequest({ text: "five by five back squat at eighty percent", library }));
    const payload = await readJson(response);

    expect(response.status).toBe(200);
    expect(payload.source).toBe("local");
    expect(payload.program).toMatchObject({
      name: "My workout",
      exercises: [{ name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" }],
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("normalizes a valid model response with known library data", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.example.test/v1/";
    process.env.OPENLLM_MODEL = "strength-model";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              name: "AI Strength Day",
              exercises: [
                { name: "bench press", sets: 4, reps: 8, percent: 82.6, lift: "bench" },
                { name: "", sets: "10", reps: "10", percent: 200, lift: "other" },
              ],
            }),
          },
        },
      ],
    })));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(jsonRequest({ text: "give me a bench day", library }));
    const payload = await readJson(response);

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      source: "ai",
      program: {
        name: "AI Strength Day",
        exercises: [{ name: "Bench Press", sets: "4", reps: "8", percent: 83, lift: "bench" }],
      },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://llm.example.test/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
  });

  it("falls back locally when the model endpoint fails or returns unusable JSON", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));

    const response = await POST(jsonRequest({ text: "bench press 3x5 at 70 percent", library }));
    const payload = await readJson(response);

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      source: "local",
      program: {
        exercises: [{ name: "Bench Press", sets: "3", reps: "5", percent: 70, lift: "bench" }],
      },
    });
  });
});
