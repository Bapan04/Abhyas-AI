"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/client/api";
import { difficultyLabel } from "@/client/format";
import { Alert, Button, Card, StateMessage, cx } from "@/components/ui";
import type { CatalogDTO, Difficulty } from "@/shared/types";
import { DIFFICULTIES } from "@/shared/types";

const DIFFICULTY_OPTIONS: (Difficulty | null)[] = [null, ...DIFFICULTIES];

export default function SetupPage() {
  const router = useRouter();
  const [catalog, setCatalog] = useState<CatalogDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [roleId, setRoleId] = useState<string | null>(null);
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty | null>(null);
  const [questionCount, setQuestionCount] = useState(5);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await api.getCatalog();
      setCatalog(data);
      setQuestionCount(data.limits.defaultQuestions);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load the interview options.");
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  /**
   * Idempotency key for "create session". It is stable for one configuration,
   * so a double click or an automatic retry returns the same interview, and
   * it changes whenever the selection changes.
   */
  const clientRequestId = useMemo(
    () => crypto.randomUUID(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roleId, topicIds.join(","), difficulty, questionCount],
  );

  const selectRole = (id: string | null) => {
    setRoleId(id);
    const role = catalog?.roles.find((r) => r.id === id);
    if (role) setTopicIds(role.topicIds);
  };

  const toggleTopic = (id: string) => {
    setTopicIds((current) => (current.includes(id) ? current.filter((t) => t !== id) : [...current, id]));
  };

  const selectedTopics = catalog?.topics.filter((t) => topicIds.includes(t.id)) ?? [];
  const role = catalog?.roles.find((r) => r.id === roleId) ?? null;

  // How many questions exist for this selection, to set expectations up front.
  const availableTotal = selectedTopics.reduce((sum, t) => sum + t.counts.easy + t.counts.medium + t.counts.hard, 0);
  const availableAtLevel =
    difficulty === null ? availableTotal : selectedTopics.reduce((sum, t) => sum + t.counts[difficulty], 0);
  const actualCount = Math.min(questionCount, availableTotal);

  const availabilityNote =
    topicIds.length === 0
      ? null
      : availableTotal < questionCount
        ? `Only ${availableTotal} questions exist for these topics, so the interview will have ${availableTotal}.`
        : difficulty !== null && availableAtLevel < questionCount
          ? `There are ${availableAtLevel} ${difficulty} questions for these topics. The rest will come from the nearest difficulty.`
          : null;

  const submit = async () => {
    if (submitting || topicIds.length === 0) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const session = await api.createSession({ clientRequestId, roleId, topicIds, difficulty, questionCount });
      router.push(`/interview/${session.id}`);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Could not create the interview.");
      setSubmitting(false);
    }
  };

  if (loadError) {
    return (
      <StateMessage
        title="Could not load the interview options"
        description={loadError}
        action={<Button onClick={loadCatalog}>Try again</Button>}
      />
    );
  }
  if (!catalog) {
    return <StateMessage busy title="Loading interview options…" />;
  }

  const { limits } = catalog;

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Set up your interview</h1>
      <p className="mt-1 text-ink-600">Choose a role to prefill topics, or pick the topics yourself.</p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_20rem]">
        <form
          className="space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Card>
            <fieldset>
              <legend className="text-base font-semibold">
                Target role <span className="font-normal text-ink-500">(optional)</span>
              </legend>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {[{ id: null as string | null, label: "No specific role", description: "Choose topics yourself." }, ...catalog.roles].map(
                  (option) => {
                    const checked = roleId === option.id;
                    return (
                      <label
                        key={option.id ?? "none"}
                        className={cx(
                          "flex cursor-pointer gap-3 rounded-md border p-3 text-sm transition-colors",
                          "has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600",
                          checked ? "border-brand-600 bg-brand-50" : "border-ink-200 hover:border-ink-300",
                        )}
                      >
                        <input
                          type="radio"
                          name="role"
                          className="mt-0.5 h-4 w-4 accent-brand-600"
                          checked={checked}
                          onChange={() => selectRole(option.id)}
                        />
                        <span>
                          <span className="block font-medium text-ink-900">{option.label}</span>
                          <span className="block text-ink-600">{option.description}</span>
                        </span>
                      </label>
                    );
                  },
                )}
              </div>
            </fieldset>
          </Card>

          <Card>
            <fieldset>
              <legend className="text-base font-semibold">
                Topics <span className="font-normal text-ink-500">(select one or more)</span>
              </legend>
              <div className="mt-3 flex flex-wrap gap-2">
                {catalog.topics.map((topic) => {
                  const checked = topicIds.includes(topic.id);
                  return (
                    <label
                      key={topic.id}
                      className={cx(
                        "inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors",
                        "has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600",
                        checked
                          ? "border-brand-600 bg-brand-600 text-white"
                          : "border-ink-300 bg-surface text-ink-700 hover:border-ink-400",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        onChange={() => toggleTopic(topic.id)}
                      />
                      {checked && <span aria-hidden="true">✓</span>}
                      {topic.label}
                    </label>
                  );
                })}
              </div>
              {topicIds.length === 0 && (
                <p className="mt-3 text-sm text-ink-600">Select at least one topic to continue.</p>
              )}
            </fieldset>
          </Card>

          <Card>
            <div className="grid gap-6 sm:grid-cols-2">
              <fieldset>
                <legend className="text-base font-semibold">
                  Difficulty <span className="font-normal text-ink-500">(optional)</span>
                </legend>
                <div className="mt-3 grid grid-cols-4 overflow-hidden rounded-md border border-ink-300">
                  {DIFFICULTY_OPTIONS.map((option) => {
                    const checked = difficulty === option;
                    return (
                      <label
                        key={option ?? "mixed"}
                        className={cx(
                          "flex min-h-10 cursor-pointer items-center justify-center border-r border-ink-300 text-sm font-medium last:border-r-0",
                          "has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-brand-600",
                          checked ? "bg-brand-600 text-white" : "bg-surface text-ink-700 hover:bg-ink-50",
                        )}
                      >
                        <input
                          type="radio"
                          name="difficulty"
                          className="sr-only"
                          checked={checked}
                          onChange={() => setDifficulty(option)}
                        />
                        {difficultyLabel(option)}
                      </label>
                    );
                  })}
                </div>
                <p className="mt-2 text-sm text-ink-600">Mixed starts easy and gets harder.</p>
              </fieldset>

              <div>
                <label htmlFor="question-count" className="text-base font-semibold">
                  Number of questions
                </label>
                <div className="mt-3 flex items-center gap-3">
                  <Button
                    aria-label="Fewer questions"
                    disabled={questionCount <= limits.minQuestions}
                    onClick={() => setQuestionCount((n) => Math.max(limits.minQuestions, n - 1))}
                  >
                    −
                  </Button>
                  <input
                    id="question-count"
                    type="number"
                    inputMode="numeric"
                    min={limits.minQuestions}
                    max={limits.maxQuestions}
                    value={questionCount}
                    onChange={(event) => {
                      const value = Number.parseInt(event.target.value, 10);
                      if (Number.isNaN(value)) return;
                      setQuestionCount(Math.min(limits.maxQuestions, Math.max(limits.minQuestions, value)));
                    }}
                    className="h-10 w-20 rounded-md border border-ink-300 text-center text-base tabular-nums"
                  />
                  <Button
                    aria-label="More questions"
                    disabled={questionCount >= limits.maxQuestions}
                    onClick={() => setQuestionCount((n) => Math.min(limits.maxQuestions, n + 1))}
                  >
                    +
                  </Button>
                </div>
                <p className="mt-2 text-sm text-ink-600">
                  Between {limits.minQuestions} and {limits.maxQuestions}. Allow about two minutes per question.
                </p>
              </div>
            </div>
          </Card>

          {submitError && (
            <Alert tone="error" title="Could not create the interview">
              <p>{submitError}</p>
            </Alert>
          )}

          <div className="flex items-center gap-3 lg:hidden">
            <Button type="submit" variant="primary" size="lg" loading={submitting} disabled={topicIds.length === 0} className="w-full">
              Continue to interview
            </Button>
          </div>
        </form>

        <aside aria-labelledby="summary-heading" className="lg:sticky lg:top-6 lg:self-start">
          <Card>
            <h2 id="summary-heading" className="text-base font-semibold">
              Your interview
            </h2>
            <dl className="mt-4 space-y-3 text-sm">
              <div>
                <dt className="text-ink-500">Role</dt>
                <dd className="font-medium">{role?.label ?? "Not specified"}</dd>
              </div>
              <div>
                <dt className="text-ink-500">Topics</dt>
                <dd className="font-medium">
                  {selectedTopics.length > 0 ? selectedTopics.map((t) => t.label).join(", ") : "None selected yet"}
                </dd>
              </div>
              <div>
                <dt className="text-ink-500">Difficulty</dt>
                <dd className="font-medium">{difficultyLabel(difficulty)}</dd>
              </div>
              <div>
                <dt className="text-ink-500">Questions</dt>
                <dd className="font-medium">
                  {topicIds.length > 0 ? actualCount : questionCount}
                  <span className="font-normal text-ink-500">
                    {" "}
                    · about {(topicIds.length > 0 ? actualCount : questionCount) * 2} min
                  </span>
                </dd>
              </div>
            </dl>

            {availabilityNote && (
              <Alert tone="info" className="mt-4">
                <p>{availabilityNote}</p>
              </Alert>
            )}

            <Button
              variant="primary"
              size="lg"
              loading={submitting}
              disabled={topicIds.length === 0}
              onClick={submit}
              className="mt-5 hidden w-full lg:inline-flex"
            >
              Continue to interview
            </Button>
            <p className="mt-3 text-xs text-ink-500">
              You will see a final summary and can test your microphone before the first question.
            </p>
          </Card>

          <Card className="mt-4 text-sm">
            <h2 className="font-semibold">How this demo is running</h2>
            <ul className="mt-2 space-y-1.5 text-ink-600">
              <li>
                Questions: {catalog.questionSource.isMock ? "representative mock dataset" : catalog.questionSource.name}
              </li>
              <li>Interviewer voice: {catalog.voice.tts === "server" ? "AI speech service" : "your browser's voice"}</li>
              <li>Transcription: {catalog.voice.stt === "server" ? "AI speech service" : "your browser's speech recognition"}</li>
              <li>
                Evaluation:{" "}
                {catalog.evaluator.isHeuristic ? "keyword-based estimate (no AI model configured)" : `AI model (${catalog.evaluator.model})`}
              </li>
            </ul>
          </Card>
        </aside>
      </div>
    </div>
  );
}
